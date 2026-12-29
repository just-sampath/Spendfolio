/** A deterministic, text-only synthetic PDF; all data are invented. */
type TextLine = [number, number, string]
export function statementPdf(name: string, ...pages: TextLine[][]) {
  const escape = (s:string) => s.replace(/([\\()])/g,'\\$1')
  const font=3+pages.length*2
  const body = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*2} 0 R`).join(' ')}] >>`,
    ...pages.flatMap((lines,i)=>{
      const stream=lines.map(([x,y,s]) => `BT /F1 11 Tf 1 0 0 1 ${x} ${y} Tm (${escape(s)}) Tj ET\n`).join('')
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${4+i*2} 0 R >>`,
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`,
      ]
    }),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let file = '%PDF-1.4\n'
  const offsets = [0]
  body.forEach((obj,i) => {offsets.push(Buffer.byteLength(file)); file += `${i+1} 0 obj\n${obj}\nendobj\n`})
  const xref = Buffer.byteLength(file)
  file += 'xref\n0 '+offsets.length+'\n0000000000 65535 f \n'
  file += offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')
  file += `trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${xref}\n%%EOF\n`
  return {name:name+'.pdf',mimeType:'application/pdf',buffer:Buffer.from(file)}
}
export function hdfcFixture(name:string,start:string,close:string,due:string,rows:[string,string,string][],total:string,debits:string,credits:string,{previous='0.00',minimum='0.00'}={}) {
  const header = ['HDFC Bank - fictional test statement','Statement period: '+start+' to '+close,'Payment due date: '+due,
    'Total amount due INR '+total,'Minimum amount due INR '+minimum,'Previous balance INR '+previous,
    'Total debits INR '+debits,'Total credits INR '+credits,'Finance charges INR 0.00']
  return statementPdf(name,[
    ...header.map((line,i):TextLine=>[30,802-i*23,line]),
    [28,569,'Domestic Transactions'],[28,545,'DATE & TIME'],[154,545,'TRANSACTION DESCRIPTION'],
    [377,545,'REWARDS'],[463,545,'AMOUNT'],[570,545,'PI'],
    ...rows.flatMap(([on,description,amount],i):TextLine[]=>[[28,511-i*29,on],[154,511-i*29,description],[395,511-i*29,'0'],[452,511-i*29,amount]]),
  ])
}
