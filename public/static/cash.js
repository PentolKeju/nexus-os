'use strict';
// Browser-only. Only the aggregate report is sent to the Worker.
function cashSummary(text) {
  if (text.length>100000) throw Error('CSV exceeds 100,000 characters.');
  const data=[], row=[];
  let quoted=false, word='';
  text=text.trim().replace(/\r\n?/g,'\n')+'\n';
  for (let n=0;n<text.length;n++){
    const c=text[n];
    if (c==='"'){
      if(quoted && text[n+1]==='"'){n++;word+='"'}
      else quoted=!quoted;
    } else if(!quoted && (c===','||c==='\n')){
      row.push(word.trim()); word='';
      if (c==='\n')data.push(row.splice(0));
    } else word+=c;
  }
  const header=data.shift();
  const columns=['date','description','type','amount'];
  if(quoted || header?.length!==columns.length || columns.some((name,i)=>header[i]!==name) || !data.length || data.length>1000)
    throw Error('Use date,description,type,amount and 1–1,000 rows.');
  const sums=new Map(),total={income:0n,expense:0n};
  for (const [i,item] of data.entries()){
    const [date,description,type,value]=item;
    if(item.length!==4||!description||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
       new Date(date).toISOString().slice(0,10)!==date||!['income','expense'].includes(type)||
       !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)||Number(value)<=0)
      throw Error('Check CSV row '+(i+2)+'. Use positive amounts and ISO dates.');
    const [a,b='']=value.split('.');
    const cents=BigInt(a)*100n+BigInt(b.padEnd(2,'0'));
    const month=date.slice(0,7);
    if(!sums.has(month))sums.set(month,{income:0n,expense:0n});
    sums.get(month)[type]+=cents;
    total[type]+=cents;
  }
  const fmt=v=>(v<0n?'-':'')+(v<0n?-v:v).toString().padStart(3,'0').replace(/(\d{2})$/,'.$1');
  const rows=['Cash flow · '+data.length+' transactions','Income '+fmt(total.income),'Expenses '+fmt(total.expense),
    'Net '+fmt(total.income-total.expense),'','Monthly net'];
  for(const key of [...sums.keys()].sort())rows.push(key+'  '+fmt(sums.get(key).income-sums.get(key).expense));
  return rows.join('\n');
}
