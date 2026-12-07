#!/bin/bash
A=http://localhost:4101/api
T=$(curl -s -X POST $A/auth/login -H 'content-type: application/json' -d '{"email":"demo@carbon.test","password":"Passw0rd!"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
H="Authorization: Bearer $T"; J='content-type: application/json'
D1=$(date -u -v+3H +%Y-%m-%dT%H:%M:%SZ); D2=$(date -u -v+6H +%Y-%m-%dT%H:%M:%SZ); D3=$(date -u -v+1d +%Y-%m-%dT%H:%M:%SZ)
TODAY=$(date +%Y-%m-%d); WEEK=$(date -v-30d +%Y-%m-%d)
for body in \
 "{\"kind\":\"cash\",\"nickname\":\"Shop cash\",\"openingBalance\":12000,\"openingDate\":\"$WEEK\"}" \
 "{\"kind\":\"wallet\",\"nickname\":\"Paytm\",\"provider\":\"Paytm\",\"openingBalance\":0,\"openingDate\":\"$WEEK\"}" \
 "{\"kind\":\"bank\",\"nickname\":\"Business current account\",\"bankName\":\"Federal Bank\",\"accountHolderName\":\"Menon Offset Printers\",\"accountNumber\":\"12340100056789\",\"ifscCode\":\"FDRL0001234\",\"openingBalance\":85000,\"openingDate\":\"$WEEK\"}"; do
 curl -s -X POST $A/payment-accounts -H "$H" -H "$J" -d "$body" | head -c 120; echo; done
w() { curl -s -X POST $A/walk-in-jobs -H "$H" -H "$J" -d "$1" | head -c 110; echo; }
w "{\"customerName\":\"Anil Kumar\",\"customerPhone\":\"9847111222\",\"jobType\":\"printing\",\"description\":\"Resume prints, 20 copies, colour\",\"specifications\":{\"quantity\":20,\"colorMode\":\"color\",\"sides\":\"single\",\"paperSize\":\"A4\"},\"timeline\":{\"estimatedCompletion\":\"$D1\",\"priority\":\"medium\"},\"pricing\":{\"estimatedCost\":200}}"
w "{\"customerName\":\"Sneha Pillai\",\"customerPhone\":\"9895222333\",\"jobType\":\"lamination\",\"description\":\"ID card lamination, 15 cards\",\"specifications\":{\"quantity\":15,\"finishing\":[\"lamination\"]},\"timeline\":{\"estimatedCompletion\":\"$D2\",\"priority\":\"high\"},\"pricing\":{\"estimatedCost\":150,\"advancePaid\":50,\"advanceMethod\":\"upi\"}}"
w "{\"customerName\":\"Fathima Traders\",\"customerPhone\":\"9446333444\",\"jobType\":\"large_format\",\"description\":\"Shop signage flex 8x3 ft\",\"specifications\":{\"quantity\":1},\"timeline\":{\"estimatedCompletion\":\"$D3\",\"priority\":\"medium\"},\"pricing\":{\"estimatedCost\":1800,\"advancePaid\":500,\"advanceMethod\":\"cash\"}}"
e() { curl -s -X POST $A/emergency-orders -H "$H" -H "$J" -d "$1" | head -c 110; echo; }
e "{\"customerName\":\"Hillview School\",\"customerPhone\":\"9544678901\",\"orderDetails\":\"500 exam hall tickets, needed before 9 AM tomorrow\",\"estimatedAmount\":3500,\"advancePaid\":1000,\"priority\":\"urgent\",\"expectedCompletion\":\"$D3\"}"
e "{\"customerName\":\"Aster Dental Clinic\",\"customerPhone\":\"9961345678\",\"orderDetails\":\"Prescription pads, 20 pads, same day\",\"estimatedAmount\":2200,\"priority\":\"high\",\"expectedCompletion\":\"$D2\"}"
