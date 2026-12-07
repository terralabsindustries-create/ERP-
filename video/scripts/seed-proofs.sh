#!/bin/bash
# Creates sample proofs through the real API of the LOCAL demo backend (port 4101).
A=http://localhost:4101/api
T=$(curl -s -X POST $A/auth/login -H 'content-type: application/json' -d '{"email":"demo@carbon.test","password":"Passw0rd!"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $T"
JOBS=$(curl -s "$A/jobs?limit=100" -H "$H")
jid() { echo "$JOBS" | python3 -c "import sys,json;d=json.load(sys.stdin);L=d.get('data',{}).get('jobs') or d.get('data') or d.get('jobs');print(next(j['_id'] for j in L if j['title'].startswith('$1')))"; }
mk() { # file title jobprefix
  FID=$(curl -s -X POST $A/files/upload -H "$H" -F "file=@assets/sample-artwork/$1.png" -F "category=proof" | python3 -c 'import sys,json;d=json.load(sys.stdin);print((d.get("data",{}).get("file") or d.get("data") or d.get("file"))["_id"])')
  curl -s -X POST $A/proofs -H "$H" -H 'content-type: application/json' -d "{\"jobId\":\"$(jid "$3")\",\"title\":\"$2\",\"status\":\"sent\",\"sentVia\":\"whatsapp\",\"expiryDays\":3,\"files\":[{\"fileId\":\"$FID\"}]}" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(d.get("status"),d.get("message"),(d.get("data",{}).get("proof") or d.get("data") or {}).get("_id"))'
}
mk gym-leaflet "Gym leaflet — front" "Gym leaflets"
mk product-label "Coconut oil label" "Product labels"
mk menu-card "Menu card — specials" "Packaging boxes"
