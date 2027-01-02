import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allMeasures, reportCsv, reportTotals } from '../../src/data/reports/report-scope'
import type { ReportRollup } from '../../src/data/reports/report-scope'
import { budgetSpent } from '../../src/domain/planning/budgets'

const rollup=(month:string):ReportRollup=>({month,entries:0,income:0,spend:0,cashback:0,refund:0,cashIn:0,cashOut:0,categories:{},days:{},accounts:{},projects:{}})
const months:ReportRollup[]=[
  // A month with every figure, and paise such as .05 and .50.
  { ...rollup('2026-01'), income: 100_05, spend: 40_50, reimbursements: 5_05, loanContributions: 1_50, net: 59_55, cashback: 5, refund: 50, cashIn: 100_05, cashOut: 40_50, rewardSavings: 2_05, rewardCredits: 1_50 },
  // A month that spent more than it took in, with a refund larger than the spending.
  { ...rollup('2026-02'), income: 0, spend: -10_05, net: -20_50, cashback: -50, refund: -5, cashIn: 0, cashOut: 1234567_05 },
  // A month with no net or optional figure: net is then income less spending.
  { ...rollup('2026-03'), income: 20_00, spend: 70_50 },
  { ...rollup('2026-04') },
]

test('the totals export keeps every column and every paisa',()=>{
  assert.equal(reportCsv(months,allMeasures),[
    'Month,Income INR,Personal spending INR,Reimbursements INR,Earmarked loan contributions (not income) INR,Net income less personal spending INR,Cashback INR,Refunds INR,Cash in INR,Cash out INR,Net liquid cash flow INR,Checkout reward savings INR,Issuer reward credit INR',
    '2026-01,100.05,40.50,5.05,1.50,59.55,0.05,0.50,100.05,40.50,59.55,2.05,1.50',
    '2026-02,0.00,-10.05,0.00,0.00,-20.50,-0.50,-0.05,0.00,1234567.05,-1234567.05,0.00,0.00',
    '2026-03,20.00,70.50,0.00,0.00,-50.50,0.00,0.00,0.00,0.00,0.00,0.00,0.00',
    '2026-04,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00,0.00',
  ].join('\n'))
})
test('the export drops what the report leaves out, so nothing left out reads as zero',()=>{
  const first=(...measures:Parameters<typeof reportCsv>[1])=>reportCsv(months.slice(0,1),measures)
  const always='1.50',cash='100.05,40.50,59.55'
  assert.equal(first('income'),'Month,Income INR,Earmarked loan contributions (not income) INR,Cash in INR,Cash out INR,Net liquid cash flow INR\n2026-01,100.05,'+always+','+cash)
  assert.equal(first('spend').split('\n')[1],'2026-01,40.50,'+always+',0.05,0.50,'+cash+',2.05,1.50')
  assert.equal(first('reimbursements').split('\n')[1],'2026-01,5.05,'+always+','+cash)
  assert.equal(first().split('\n')[1],'2026-01,'+always+','+cash)
})
test('period totals add each figure across the months',()=>{
  assert.deepEqual(reportTotals([months[0],months[1],months[3]]),{income:100_05,spend:30_45,cashback:-45,refund:45,reimbursements:5_05,net:39_05,loanContributions:1_50,
    cashIn:100_05,cashOut:1234607_55,cashFlow:-1234507_50,rewardSavings:2_05,rewardCredits:1_50})
})
test('the net on screen is the sum of the exported months, also for a month that has no net of its own',()=>{
  assert.equal(reportTotals(months).net,59_55-20_50+20_00-70_50)
})
test('the overall budget counts all spending and any other counts its category',()=>{
  const roll={spend:500_05,categories:{food:120_50,travel:-5_00}}
  assert.equal(budgetSpent({category:'all'},roll),500_05)
  assert.equal(budgetSpent({category:'food'},roll),120_50)
  assert.equal(budgetSpent({category:'travel'},roll),-5_00)
  assert.equal(budgetSpent({category:'tools'},roll),0)
  assert.equal(budgetSpent({category:'all'},undefined),0)
  assert.equal(budgetSpent({category:'food'},undefined),0)
})
