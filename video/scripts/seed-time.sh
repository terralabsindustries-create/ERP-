#!/bin/bash
A=http://localhost:4101/api
T=$(curl -s -X POST $A/auth/login -H 'content-type: application/json' -d '{"email":"demo@carbon.test","password":"Passw0rd!"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $T"
JOBS=$(curl -s "$A/jobs?limit=100" -H "$H")
jid() { echo "$JOBS" | python3 -c "import sys,json;d=json.load(sys.stdin);L=d.get('data',{}).get('jobs') or d.get('data') or d.get('jobs');print(next(j['_id'] for j in L if j['title'].startswith('$1')))"; }
e() { # jobprefix desc minutes hoursAgo billable
  S=$(date -u -v-$4H +%Y-%m-%dT%H:%M:%SZ)
  curl -s -X POST $A/time-entries -H "$H" -H 'content-type: application/json' -d "{\"jobId\":\"$(jid "$1")\",\"description\":\"$2\",\"startTime\":\"$S\",\"duration\":$3,\"billable\":$5}" | head -c 90; echo; }
e "Annual report" "Cover layout, first draft" 95 4 true
e "Annual report" "Inner pages, second proof" 70 2 true
e "Product brochure" "Brochure layout" 55 3 true
e "Flex banners" "Banner artwork" 40 1 true
e "Appointment pads" "Layout and imposition" 35 5 false
