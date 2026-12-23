#!/bin/zsh
# contact sheet of a chapter's stills: sheet.sh c03 [start] -> .work/x/sheet-c03.png
D="/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/assets/screens/$1"
S=${2:-1}
ffmpeg -loglevel error -y -start_number $S -i "$D/%03d.jpg" -frames:v 1 -vf "scale=640:-1,tile=4x5:padding=4" "/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/.work/x/sheet-$1-$S.png"
echo "/Users/macbookpro/Terra/ERP/Terra Erp/training-video-malayalam/.work/x/sheet-$1-$S.png"
