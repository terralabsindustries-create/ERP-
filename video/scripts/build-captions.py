import json,re,subprocess,os
V=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S={1:"Jobs lost in a pile of slips. Orders running late. A customer on the phone asking, \"where's my job?\"",
2:"Meet Carbon, the print flow engine that runs your shop, from the first enquiry to the final delivery.",
3:"Every job lives on one live board. Drag it from pre-press to press to dispatch, and spot what's due before it's late.",
4:"Price any job in minutes. Carbon lays out your press sheet, works out paper, plates, press time and finishing, and shows price breaks for different quantities.",
5:"Design work gets billed too. Add a design charge to your estimate, quote or invoice, and track every designer hour on a timer.",
6:"Send artwork for sign-off, and record the customer's approval before anything goes to press. No more guessing who said yes.",
7:"Send GST invoices on WhatsApp. Then set your reminders once, how many days after the due date and how often, and let Carbon follow up on overdue payments automatically.",
8:"See what each job really cost against what you billed, with stock levels that tell you when to reorder.",
9:"Counter jobs and rush orders stay on track too. Less chasing. Fewer mistakes. You, in control of every job and every rupee.",
11:"A customer calls for a price. Open the estimator, and Carbon lays out the press sheet and works out paper, plates, press time and finishing, so your price is ready in minutes.",
12:"Turn that estimate into a quotation in one click. Then print it, download the PDF, or send it to the customer on WhatsApp.",
13:"When the customer says yes, convert the quotation to a sales order, or go straight to an invoice.",
14:"Now create the job ticket. Pick the customer, add the quantity, size and paper, and set the delivery date, so the whole shop knows what to print.",
15:"When the job is ready, schedule the delivery. Choose the job, confirm the address, add the driver and vehicle, and track every delivery in one list. Customers can even check their orders on a portal link.",
16:"Then bill it. Carbon prepares a GST invoice, with CGST and SGST or IGST on every line, ready to print as a clean PDF.",
17:"When the money comes in, record the payment against the invoice, as cash, UPI or bank transfer, and see exactly which account received it.",
10:"Try Carbon free for two to three months. Pay only if you love it. Start at app.carbonprintflow.com."}
out={}
for i,t in S.items():
    f=f"{V}/assets/voice/scene-{i:02d}.mp3"
    dur=float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",f]))
    j=json.load(open(f"{V}/.work/wav/scene-{i:02d}.json"))
    ws=[(x['offsets']['from']/1000,x['offsets']['to']/1000) for x in j['transcription'] if x['text'].strip() and not x['text'].strip().startswith('[')]
    words=t.split()
    if len(ws)==len(words): tm=ws; mode='whisper'
    else:
        a,b=ws[0][0],ws[-1][1]; L=[len(w)+2 for w in words]; tot=sum(L); c=a; tm=[]
        for l in L:
            d=(b-a)*l/tot; tm.append((c,c+d)); c+=d
        mode='proportional'
    print(i,round(dur,2),len(ws),len(words),mode)
    out[i]={"duration":round(dur,3),"words":[{"text":w,"start":round(s,3),"end":round(e,3)} for w,(s,e) in zip(words,tm)]}
json.dump(out,open(f"{V}/src/captions.json","w"),indent=1)
