#!/usr/bin/env bash
# Neuron site (192.168.32.x): move the phones and the Cisco trunk from the old Issabel to the new Neuron
# server by giving Neuron the Issabel address 192.168.32.17. Phones and Cisco keep pointing at .17 unchanged.
# Run from the Mac:
#
#   bash cutover-neuron-32.sh check          # read-only: both servers, phones, trunk
#   bash cutover-neuron-32.sh prepare        # Neuron only: install arping, save network backup (no call impact)
#   bash cutover-neuron-32.sh lower-expiry   # Issabel: phones re-register every 2 min (sip reload, calls not dropped)
#   bash cutover-neuron-32.sh go             # THE SWITCH: Issabel .17 -> .20, Neuron takes .17, Cisco trunk on
#   bash cutover-neuron-32.sh rollback       # back to Issabel on .17 within ~1 minute
#   bash cutover-neuron-32.sh restore-expiry # Issabel: undo lower-expiry
#
# Needs: passwordless sudo for voip-asterisk on Neuron (sudo -n) and for support_ssh on Issabel.
# Issabel keeps running on .20 after "go" so rollback is instant. Do NOT reboot Issabel while Neuron holds .17
# unless "go" finished (it makes the .20 address persistent, so a reboot is safe after that).
set -euo pipefail

ISSABEL_OLD=192.168.32.17
ISSABEL_PARK=192.168.32.20          # free on 2026-12-13 (no ARP reply); re-checked by "go"
NEURON_OWN=192.168.32.238
GW=192.168.32.18
CISCO=192.168.32.15
NEURON_NIC=ens34
ISSABEL_NIC=eth0
TRUNK_ID=tcisco
BK=/root/cutover-neuron-32           # backup dir on Neuron

N() { ssh -o BatchMode=yes -o IdentitiesOnly=yes -o ConnectTimeout=8 -i ~/.ssh/id_ed25519 "voip-asterisk@$NEURON_OWN" "$@"; }
I() { local h=${ISSABEL_HOST:-$ISSABEL_OLD}; ssh -o BatchMode=yes -o ConnectTimeout=8 -o HostKeyAlias=$ISSABEL_OLD "support_ssh@$h" "$@" 2>&1 | grep -v -i 'post-quantum\|store now\|pq.html' || true; }
issabel_host() { if ssh -o BatchMode=yes -o ConnectTimeout=4 -o HostKeyAlias=$ISSABEL_OLD "support_ssh@$ISSABEL_PARK" true 2>/dev/null; then echo $ISSABEL_PARK; else echo $ISSABEL_OLD; fi; }
say() { printf '\n== %s\n' "$*"; }

trunk_sql() { # $1 = true|false
  echo "UPDATE \"ConfigEntry\" SET data=(SELECT jsonb_agg(CASE WHEN t->>'id'='$TRUNK_ID' THEN jsonb_set(t,'{on}','$1'::jsonb) ELSE t END) FROM jsonb_array_elements(data::jsonb) t), \"updatedAt\"=now(), \"updatedBy\"='cutover-neuron-32' WHERE key='trunks';"
}
set_trunk() { # $1 = true|false ; panel regenerates + reloads Asterisk when the API reconnects to AMI
  N "sudo -n -u postgres psql -d callcenter -v ON_ERROR_STOP=1 -qc \"$(trunk_sql "$1" | sed 's/"/\\"/g')\" && sudo -n systemctl restart callcenter-api && for i in \$(seq 1 30); do curl -s -m2 http://127.0.0.1:3000/api/health | grep -q '\"ami\":true' && break; sleep 1; done; sleep 3; sudo -n asterisk -rx 'pjsip show endpoints' | grep -i -E 'trunk|Endpoint:' | head -n 12"
}

case "${1:-}" in
check)
  H=$(issabel_host); say "Issabel ($H)"
  ISSABEL_HOST=$H I "ip -4 -o addr show $ISSABEL_NIC | awk '{print \$4}'; sudo -n asterisk -rx 'core show channels count' | head -n 2; sudo -n asterisk -rx 'sip show peers' | tail -n 9"
  say "Neuron"
  N "ip -4 -o addr show $NEURON_NIC | awk '{print \$4}'; ip route | grep -E '^default|$NEURON_NIC'; for s in asterisk callcenter-api nginx postgresql; do printf '%-16s %s\n' \$s \$(systemctl is-active \$s); done; sudo -n asterisk -rx 'core show channels count' | head -n 2; sudo -n asterisk -rx 'pjsip show contacts' | grep -E 'Contact:' ; sudo -n asterisk -rx 'pjsip show endpoints' | grep -E 'Endpoint:' "
  ;;

prepare)
  say "Neuron: arping + network backup (no change to the running network)"
  N "set -e; sudo -n true; command -v arping >/dev/null || sudo -n DEBIAN_FRONTEND=noninteractive apt-get install -y -q iputils-arping >/dev/null; command -v arping;
     sudo -n mkdir -p $BK; sudo -n cp -a /etc/netplan/. $BK/netplan/ 2>/dev/null || { sudo -n mkdir -p $BK/netplan; sudo -n cp -a /etc/netplan/. $BK/netplan/; };
     resolvectl dns $NEURON_NIC | sed 's/.*: //' | sudo -n tee $BK/dns >/dev/null; echo DNS: \$(sudo -n cat $BK/dns); sudo -n ls -la $BK/netplan"
  say "Is the park address $ISSABEL_PARK still free?"
  N "ping -c1 -W1 $ISSABEL_PARK >/dev/null && echo 'IN USE - pick another ISSABEL_PARK' || echo free"
  ;;

lower-expiry)
  say "Issabel: maxexpiry=120 (phones re-register every ~2 min). Calls are not dropped by sip reload."
  I "sudo -n cp -n /etc/asterisk/sip_general_custom.conf /etc/asterisk/sip_general_custom.conf.before-cutover; grep -q '^maxexpiry=' /etc/asterisk/sip_general_custom.conf || echo 'maxexpiry=120' | sudo -n tee -a /etc/asterisk/sip_general_custom.conf >/dev/null; sudo -n asterisk -rx 'sip reload'; sleep 1; sudo -n asterisk -rx 'sip show settings' | grep -i 'reg. m.* duration'"
  echo "Wait at least 1 hour (old 3600 s registrations must renew) before 'go'."
  ;;

restore-expiry)
  H=$(issabel_host)
  ISSABEL_HOST=$H I "sudo -n sed -i '/^maxexpiry=120\$/d' /etc/asterisk/sip_general_custom.conf; sudo -n asterisk -rx 'sip reload'; sudo -n asterisk -rx 'sip show settings' | grep -i 'reg. m.* duration'"
  ;;

go)
  say "Pre-checks"
  N "sudo -n true && command -v arping >/dev/null && sudo -n test -d $BK/netplan" || { echo "Run 'prepare' first (and passwordless sudo on Neuron)."; exit 1; }
  N "ping -c1 -W1 $ISSABEL_PARK >/dev/null" && { echo "$ISSABEL_PARK answers ping - in use, stop."; exit 1; }
  I "sudo -n asterisk -rx 'core show channels count' | head -n 2"
  a=${CONFIRM:-}; [ "$a" = GO ] || read -r -p "Active calls above will drop on Issabel. Type GO to switch now: " a < /dev/tty; [ "$a" = GO ] || exit 1

  say "1/4 Neuron: Cisco trunk ON"
  set_trunk true

  say "2/4 Issabel: $ISSABEL_OLD -> $ISSABEL_PARK (persistent; Asterisk keeps running for rollback)"
  I "sudo -n setsid bash -c 'sysctl -qw net.ipv4.conf.$ISSABEL_NIC.promote_secondaries=1; ip addr add $ISSABEL_PARK/24 dev $ISSABEL_NIC; \
     nmcli con mod $ISSABEL_NIC ipv4.addresses \"$ISSABEL_PARK/24,10.192.131.70/30\"; ip addr del $ISSABEL_OLD/24 dev $ISSABEL_NIC' >/dev/null 2>&1 < /dev/null &" || true
  sleep 3
  ssh -o BatchMode=yes -o ConnectTimeout=5 -o HostKeyAlias=$ISSABEL_OLD "support_ssh@$ISSABEL_PARK" "ip -4 -o addr show $ISSABEL_NIC | awk '{print \$4}'" 2>/dev/null || echo "WARN: Issabel not reachable on $ISSABEL_PARK yet"

  say "3/4 Neuron: take $ISSABEL_OLD as primary address (+ keep $NEURON_OWN), announce with gratuitous ARP"
  N "sudo -n setsid bash -c '
      DNS=\$(cat $BK/dns | tr \" \" \",\"); [ -n \"\$DNS\" ] || DNS=$GW
      for f in /etc/netplan/*.yaml; do mv \"\$f\" $BK/active-before-go-\$(basename \"\$f\"); done
      mkdir -p /etc/cloud/cloud.cfg.d; echo \"network: {config: disabled}\" > /etc/cloud/cloud.cfg.d/99-cutover-neuron-32.cfg
      cat > /etc/netplan/01-cutover-neuron-32.yaml <<NET
network:
  version: 2
  ethernets:
    $NEURON_NIC:
      dhcp4: false
      addresses: [$ISSABEL_OLD/24, $NEURON_OWN/24]
      routes:
        - to: default
          via: $GW
      nameservers:
        addresses: [\$DNS]
NET
      chmod 600 /etc/netplan/01-cutover-neuron-32.yaml
      netplan apply
      arping -U -c 3 -I $NEURON_NIC $ISSABEL_OLD; arping -A -c 3 -I $NEURON_NIC $ISSABEL_OLD
    ' > /tmp/cutover-go.log 2>&1 < /dev/null &"
  sleep 12
  N "ip -4 -o addr show $NEURON_NIC | awk '{print \$4}'; cat /tmp/cutover-go.log | tail -n 4; ping -c1 -W1 $CISCO >/dev/null && echo 'cisco reachable'"

  say "4/4 Status (phones appear as they re-register)"
  sleep 20
  bash "$0" check
  echo; echo "Test now: one inbound call (to the clinic number) and one outbound (9 + mobile). If anything is wrong: bash $0 rollback"
  ;;

rollback)
  say "1/3 Neuron: give back $ISSABEL_OLD (restore previous netplan)"
  N "sudo -n setsid bash -c '
      rm -f /etc/netplan/01-cutover-neuron-32.yaml /etc/cloud/cloud.cfg.d/99-cutover-neuron-32.cfg
      for f in $BK/active-before-go-*.yaml; do [ -e \"\$f\" ] && mv \"\$f\" /etc/netplan/\$(basename \"\$f\" | sed s/^active-before-go-//); done
      ip addr del $ISSABEL_OLD/24 dev $NEURON_NIC 2>/dev/null; netplan apply
    ' > /tmp/cutover-rollback.log 2>&1 < /dev/null &"
  sleep 8
  say "2/3 Issabel: back to $ISSABEL_OLD + gratuitous ARP"
  ISSABEL_HOST=$ISSABEL_PARK I "sudo -n setsid bash -c 'ip addr add $ISSABEL_OLD/24 dev $ISSABEL_NIC; nmcli con mod $ISSABEL_NIC ipv4.addresses \"$ISSABEL_OLD/24,10.192.131.70/30\"; \
     arping -U -c 3 -I $ISSABEL_NIC $ISSABEL_OLD; arping -A -c 3 -I $ISSABEL_NIC $ISSABEL_OLD; ip addr del $ISSABEL_PARK/24 dev $ISSABEL_NIC' >/dev/null 2>&1 < /dev/null &" || true
  sleep 8
  say "3/3 Neuron: Cisco trunk OFF"
  set_trunk false
  bash "$0" check
  ;;

*) sed -n '2,15p' "$0"; exit 1 ;;
esac
