"""Generate only fictional statement PDFs. Run with reportlab and Pillow."""
from io import BytesIO
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from reportlab.lib.pdfencrypt import StandardEncryption

root = Path(__file__).parent
lines = [
    (30, 40, 'Credit card statement'),
    (30, 68, 'Statement period: 01/11/2026 to 30/11/2026'),
    (30, 92, 'Payment due date: 19/12/2026'),
    (30, 117, 'Total amount due INR 102.29'),
    (30, 139, 'Minimum amount due INR 12.00'),
    (30, 161, 'Previous balance INR 0.00'),
    (30, 183, 'Total debits INR 125.24'),
    (30, 205, 'Total credits INR 22.95'),
    (30, 247, 'Date'), (165, 247, 'Description'), (405, 247, 'Amount INR'),
    (30, 273, '05/11/2026 12:15'), (165, 273, 'FICTIONAL COFFEE SHOP'), (405, 273, 'INR 100.25'),
    (30, 302, '07/11/2026'), (165, 302, 'FICTIONAL BUS TICKET'), (405, 302, 'INR 24.99'),
    (30, 331, '09/11/2026'), (165, 331, 'PAYMENT RECEIVED'), (405, 331, 'INR 20.00 CR'),
    (30, 360, '11/11/2026'), (165, 360, 'CASHBACK'), (405, 360, 'INR 2.95 CR'),
]

def build(out, password=None, scanned=False):
    sheet=canvas.Canvas(str(out),pagesize=(595,842),
        encrypt=StandardEncryption(password, ownerPassword='fictional owner password', strength=128) if password else None,
        invariant=True)
    sheet.setTitle('Synthetic INR card statement')
    sheet.setAuthor('Spendfolio test fixtures')
    if scanned:
        scale=3
        im=Image.new('RGB',(595*scale,842*scale),'white')
        draw=ImageDraw.Draw(im)
        font=ImageFont.truetype('DejaVuSans.ttf', 12*scale)
        for x,y,s in lines: draw.text((x*scale,y*scale),s,font=font,fill='black')
        b=BytesIO();im.save(b,format='PNG')
        sheet.drawImage(ImageReader(b),0,0,595,842)
    else:
        sheet.setFont('Helvetica',12)
        for x,y,s in lines:sheet.drawString(x,842-y,s)
    sheet.showPage()
    sheet.save()

if __name__=='__main__':
    build(root/'native.pdf')
    build(root/'protected.pdf',password='test PDF passphrase')
    build(root/'scan.pdf',scanned=True)
