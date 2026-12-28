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

def build_date_fixtures():
    # Entirely invented image. The right-most date is separated vertically
    # from its label and horizontally from the minimum payment amount.
    scale = 3
    image = Image.new('RGB', (595 * scale, 842 * scale), 'white')
    draw = ImageDraw.Draw(image)
    draw.rectangle((410 * scale, 250 * scale, 594 * scale, 312 * scale), fill='#22304c')

    def scan_text(x, y, text, points=11, fill='black'):
        font = ImageFont.truetype('DejaVuSans.ttf', points * scale)
        draw.text((x * scale, y * scale), text, font=font, fill=fill)

    scan_text(32, 37, 'HDFC Bank - fictional test statement', 14)
    scan_text(32, 70, 'Statement date: 30 Nov 2026')
    for x, y, text in [(425, 263, 'MINIMUM DUE'), (513, 263, 'DUE DATE'),
                       (425, 288, '42.00'), (513, 288, '14 Dec, 2026')]:
        scan_text(x, y, text, 8, 'white')
    scan_text(30, 353, 'Domestic Transactions')
    for x, text in [(30, 'DATE & TIME'), (170, 'TRANSACTION DESCRIPTION'),
                    (385, 'REWARDS'), (467, 'AMOUNT'), (567, 'PI')]:
        scan_text(x, 379, text)
    for x, text in [(30, '05/11/2026'), (171, 'FICTIONAL SHOP'), (393, '0'), (459, 'INR 125.00')]:
        scan_text(x, 409, text)
    buffer = BytesIO()
    image.save(buffer, format='PNG')
    scan = canvas.Canvas(str(root/'hdfc-stacked-due-scan.pdf'), pagesize=(595, 842), invariant=True)
    scan.setTitle('Fictional stacked due date')
    scan.drawImage(ImageReader(buffer), 0, 0, 595, 842)
    scan.save()

    scapia = canvas.Canvas(str(root/'scapia-split-cycle.pdf'), pagesize=(595, 842), invariant=True)
    scapia.setTitle('Fictional cycle in a continuation header')

    def page(lines):
        scapia.setFont('Helvetica', 11)
        for x, y, text in lines:
            scapia.drawString(x, 842-y, text)
        scapia.showPage()

    page([(25, 45, 'Scapia Federal Bank - fictional'), (310, 76, 'Account summary'),
          (30, 100, 'Statement date: 01 Dec 2026'), (30, 130, 'Due date: 14 Dec 2026')])
    page([(30, 162, 'Your Transactions'), (70, 192, '19-11-2026'), (180, 192, 'FICTIONAL SHOP'), (435, 192, 'INR 100.00')])
    page([(509, 70, 'Billing Cycle'), (425, 86, '01 Nov 2026 - 30 Nov 2026'),
          (30, 162, 'Your EMI transactions'), (70, 192, '01-12-2026'), (180, 192, 'FICTIONAL PLAN'), (435, 192, 'INR 25.00')])
    scapia.save()


if __name__=='__main__':
    build(root/'native.pdf')
    build(root/'protected.pdf',password='test PDF passphrase')
    build(root/'scan.pdf',scanned=True)

    # HDFC-shaped, entirely invented rows. The closing and opening dates are
    # intentionally absent so the review must not borrow the generation date.
    review = canvas.Canvas(str(root/'reconciliation.pdf'), pagesize=(595,842), invariant=True)
    review.setTitle('Synthetic statement review fixture')
    review.setAuthor('Spendfolio test fixtures')
    review.setFont('Helvetica', 11)
    for i, text in enumerate([
        'HDFC Bank - fictional test statement', 'Statement Date: 01/12/2026', 'Payment due date: 19/12/2026',
        'Total amount due INR 645.37', 'Minimum amount due INR 35.00', 'Previous balance INR 234.50',
        'Total debits INR 641.75', 'Total credits INR 230.75', 'Finance charges INR 0.00',
    ]):
        review.drawString(30,802-i*23,text)
    review.drawString(28,569,'Domestic Transactions')
    for x, text in [(28,'DATE & TIME'),(154,'TRANSACTION DESCRIPTION'),(377,'REWARDS'),(463,'AMOUNT'),(570,'PI')]:
        review.drawString(x,545,text)
    for i, (on,desc,amount) in enumerate([
        ('05/11/2026 12:15','FICTIONAL COFFEE SHOP','INR 180.25'),
        ('07/11/2026','FICTIONAL TRAIN TICKET','INR 461.50'),
        ('09/11/2026','PAYMENT RECEIVED','INR 200.00 CR'),
        ('11/11/2026','CASHBACK','INR 30.75 CR'),
    ]):
        y=511-i*29
        for x,text in [(28,on),(154,desc),(395,'0'),(452,amount)]:
            review.drawString(x,y,text)
    review.save()
    build_date_fixtures()
