'use strict';

(() => {
  const items = ['Wheat', 'Rice', 'Jowar', 'Sugar'];
  const shop=false,storeKey='sample-ration',demoCount=50;
  let cache;
  const rosterVersion = 2;
  const salesColumns = ['Day (IST)', 'Allotment month', 'Transaction', 'Cardholder ID', 'Cardholder', 'RC number',
    'Item', 'Issued kg', 'Outcome', 'Sold by ID', 'Sold by', 'Time (IST)', 'Reversed', 'Reversed by',
    'Correction reason', 'Reversed at (IST)', 'Scheme'];
  const stockSchemes=['PHH','AAY','Unassigned'];
  const schemeRates={PHH:{Rice:3,Jowar:2},AAY:{Rice:20,Jowar:15,Sugar:1}};
  const ledgerColumns = ['Time (IST)', 'Stock month', 'Item', 'Movement', 'Net kg', 'Balance after (kg)', 'Reference', 'Staff ID', 'Scheme'];
  const receiptColumns = ['Month', 'Delivery Reference', 'Item', 'Received kg', 'Scheme'];
  const summaryColumns = ['Month', 'Item', 'Allotted kg', 'Issued kg', 'Pending kg'];

  function fail(message, status = 400) {
    throw Object.assign(new Error(message), {status});
  }

  const dateFormat = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });

  function stamp() {
    const parts = Object.fromEntries(dateFormat.formatToParts(new Date()).map((part) => [part.type, part.value]));
    return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute + ':' + parts.second + '+05:30';
  }

  function quantity(value) {
    const input = String(value ?? '').trim();
    if (!/^-?\d+(?:\.\d{1,3})?$/.test(input) || Math.abs(Number(input)) > 1_000_000) {
      fail('Enter kilograms with up to three decimal places.');
    }
    return Math.round(Number(input) * 1000);
  }

  function field(value, name, maximum = 120) {
    const text = String(value ?? '').trim();
    if (!text || text.length > maximum) fail(name + ' is required and must fit within ' + maximum + ' characters.');
    return text;
  }

  function monthValue(value) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) fail('Choose a valid month.');
    return value;
  }

  const emptyAmounts = () => Object.fromEntries(items.map((item) => [item, 0]));

  function familyCoverage({units,family}) {
    const unique = new Map();
    for (const line of String(family ?? '').split(/\r?\n/)) {
      const name=line.trim().replace(/\s+/g,' ');
      if (name && !unique.has(name.toLowerCase())) unique.set(name.toLowerCase(),name);
    }
    const names=[...unique.values()];
    const registered=units ?? names.length;
    return {registered,names,missing:Math.max(0,registered-names.length),extra:Math.max(0,names.length-registered)};
  }

  function stockScheme(value, allowUnassigned=false) {
    const input=String(value ?? '').trim().toUpperCase();
    if (input==='PHH' || input==='PPHH') return 'PHH';
    if (['AAY','ANTYODAYA','ANTYODAY','ANTYADAY'].includes(input)) return 'AAY';
    if (allowUnassigned && (!input || input==='UNASSIGNED')) return 'Unassigned';
    fail('Choose PHH or Antyodaya (AAY).');
  }

  function schemeFor(card,month) {
    return card.schemes?.[month] || card.scheme || 'Unassigned';
  }

  function stockItem(value) {
    const label=String(value ?? '').trim().toLowerCase();
    return items.find((name)=>name.toLowerCase()===label) || (['jwar','jowar'].includes(label)?'Jowar':null);
  }

  function demoHolder(number, month) {
    const size = 2 + number % 5;
    const name = 'Demo Household ' + String(number).padStart(2,'0');
    return {
      id:'RC-DEMO-' + String(number).padStart(3, '0'),
      rc:'DEMO-MH-' + String(number).padStart(4, '0'),
      name,mobile:'',scheme:number%5?'PHH':'AAY',units:size,
      family:[name, ...Array.from({length:size - 1}, (_, index) => 'Demo member ' + (index + 2))].join('\n'),
      kyc:number % 4 !== 0,
      allotments:{[month]:{Wheat:0,Rice:number%5?size*3000:20000,Jowar:number%5?size*2000:15000,Sugar:number%5?0:1000}},
    };
  }

  function seed() {
    const month = stamp().slice(0, 7);
    const staff = [{id:'admin',name:'Demo Admin',role:'admin'}, ...[1,2,3].map((index) =>
      ({id:'operator' + index,name:'Demo Operator ' + index,role:'operator'}))]
      .map((record) => ({...record,active:true}));
    const holders = Array.from({length:demoCount}, (_, index) => demoHolder(index + 1, month));
    const db = {rosterVersion,staff,holders,ledger:[],visits:[],imports:[]};
    for(const [scheme,amounts] of Object.entries({PHH:{Rice:480000,Jowar:320000},AAY:{Rice:200000,Jowar:150000,Sugar:10000}}))
      for(const [item,q] of Object.entries(amounts))move(db,item,q,month,'Opening','Demo stock','admin',scheme);
    for (let index = 0; index < 8; index++) {
      const holder = holders[index];
      issue(db,{request_id:'DEMO-SALE-00' + (index + 1),holder:holder.id,month,lines:{
        Rice:{status:'sell',kg:index===7?6:holder.allotments[month].Rice / 1000},
        Jowar:index % 2 ? {status:'sell',kg:2} : {status:'skip'},
      }}, staff[1 + index % 3]);
    }
    return db;
  }

  function read(){if(!cache)cache=seed();return structuredClone(cache)}
  function save(db){cache=db}
  function mutate(change) {
    const operation = async () => {
      const db = read();
      const result = await change(db);
      save(db);
      return result;
    };
    return navigator.locks ? navigator.locks.request(storeKey, operation) : operation();
  }

  function findHolder(db, key) {
    const lookup = String(key ?? '').trim().replace(/^STOCKROOM:/, '');
    const value = lookup.toUpperCase();
    const holder = db.holders.find((row) => row.id === value || row.rc === value || row.token === lookup);
    if (!holder) fail('Cardholder or QR code could not be found.', 404);
    return holder;
  }

  function balances(db,scheme) {
    const stock = emptyAmounts();
    for (const row of db.ledger) if (!scheme || (row.scheme || 'Unassigned')===scheme) stock[row.item] += row.grams;
    return stock;
  }

  function stockBalances(db) {
    return Object.fromEntries(stockSchemes.map(scheme=>[scheme,balances(db,scheme)]));
  }

  function profile(db, holder, month) {
    const {allotments, ...info} = holder;
    const allotted = allotments[month] || emptyAmounts();
    const issued = emptyAmounts();
    for (const visit of db.visits) {
      if (visit.holder !== holder.id || visit.month !== month) continue;
      for (const line of activeLines(visit)) issued[line.item] += line.grams;
    }
    return {...info,scheme:schemeFor(holder,month),familyCoverage:familyCoverage(info),allotted,issued};
  }

  function move(db, item, grams, month, kind, reference, staff, scheme='Unassigned') {
    db.ledger.push({stamp:stamp(),item,grams,month,kind,reference,staff,scheme});
  }

  function issue(db, data, staff) {
    const id = field(data.request_id, 'Transaction ID', 80);
    const prior = db.visits.find((visit) => visit.id === id);
    if (prior) {
      if (prior.holder === data.holder && prior.month === data.month && prior.staff === staff.id) return id;
      fail('This transaction ID is already in use.');
    }
    const month = monthValue(data.month);
    const card = profile(db,findHolder(db,data.holder),month);
    const stock = balances(db,card.scheme);
    const lines = [];
    for (const item of items) {
      const choice = data.lines[item];
      if (!choice || choice.status === 'skip') continue;
      const pending = card.allotted[item] - card.issued[item];
      if (!pending) fail(item + ' has no pending allotment.');
      if (choice.status === 'sell') {
        const amount = quantity(choice.kg);
        if (amount <= 0 || amount > Math.min(pending,stock[item])) fail(item + ' exceeds stock or pending allotment, or is zero.');
        lines.push({item,grams:amount,status:amount === pending ? 'Sold in full' : 'Partially sold'});
      } else {
        const status = {declined:'Customer declined',unavailable:'Out of stock'}[choice.status];
        if (!status) fail('Choose a valid item outcome.');
        lines.push({item,grams:0,status});
      }
    }
    if (!lines.length) fail('Choose an outcome for at least one item.');
    db.visits.push({id,holder:card.id,name:card.name,rc:card.rc,month,stamp:stamp(),staff:staff.id,staffName:staff.name,scheme:card.scheme,lines});
    for (const line of lines) if (line.grams) move(db,line.item,-line.grams,month,'Issue',id,staff.id,card.scheme);
    return id;
  }

  function activeLines(visit) {
    return visit.reversed ? [] : visit.lines.filter(line=>!line.reversal);
  }

  function reverseLines(db,visit,lines,reason,staff,when) {
    const scheme=visit.scheme || 'Unassigned';
    for (const line of lines) {
      line.reversal={when,by:staff.id,reason};
      if (line.grams) move(db,line.item,line.grams,visit.month,'Reversal',visit.id,staff.id,scheme);
    }
  }

  function reverse(db,data,staff) {
    const visit=db.visits.find(row=>row.id===data.id);
    if (!visit) fail('This transaction could not be found.',404);
    const reason=field(data.reason,'Correction reason',500);
    if (data.item!==undefined && !visit.lines.some(line=>line.item===data.item)) fail('This item is not part of the visit.',404);
    const lines=activeLines(visit).filter(line=>data.item===undefined || line.item===data.item);
    reverseLines(db,visit,lines,reason,staff,stamp());
    return {lines:lines.length};
  }

  function monthlyResetTargets(db,month) {
    return db.visits.filter(visit=>visit.stamp.slice(0,7)===month)
      .map(visit=>({visit,lines:activeLines(visit)})).filter(target=>target.lines.length);
  }

  async function resetPlan(db,month) {
    month=monthValue(month);
    const targets=monthlyResetTargets(db,month);
    const balances=new Map();
    let lines=0;
    for (const target of targets) {
      const scheme=target.visit.scheme || 'Unassigned';
      lines+=target.lines.length;
      for (const line of target.lines) {
        if (!line.grams) continue;
        const key=scheme+'|'+line.item;
        const entry=balances.get(key) || {scheme,item:line.item,grams:0};
        entry.grams+=line.grams;
        balances.set(key,entry);
      }
    }
    const fingerprint=JSON.stringify(targets.map(({visit,lines})=>[visit.id,lines.map(line=>line.item)]));
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(month+':'+fingerprint));
    const proof=Array.from(new Uint8Array(bytes),value=>value.toString(16).padStart(2,'0')).join('');
    return {month,visits:targets.length,lines,stock:[...balances.values()],proof};
  }

  async function resetMonth(db,data,staff) {
    const month=monthValue(data.month);
    if (data.confirm!==month) fail('Type the selected sales month to confirm.');
    const reason=field(data.reason,'Correction reason',500);
    const plan=await resetPlan(db,month);
    if (data.proof!==plan.proof) fail('Sales changed after the preview. Open a new preview.',409);
    const when=stamp();
    for (const {visit,lines} of monthlyResetTargets(db,month)) reverseLines(db,visit,lines,reason,staff,when);
    return plan;
  }

  function saveHolder(db,data) {
    const holder = data.id ? findHolder(db,data.id) :
      {id:'RC-' + crypto.randomUUID().slice(0,8).toUpperCase(),allotments:{}};
    const month = monthValue(data.month);
    const scheme=data.scheme===undefined?schemeFor(holder,month):
      (data.scheme==='Other'?'Other':stockScheme(data.scheme,true));
    const name = field(data.name,'Name');
    const rc = field(data.rc,'Ration card number',40).toUpperCase();
    const mobile = String(data.mobile ?? '').trim();
    const family = String(data.family ?? '').trim();
    if (db.holders.some((row) => row.rc === rc && row.id !== holder.id)) fail('This RC number already exists.');
    if (mobile && !/^\+?[0-9]{7,15}$/.test(mobile)) fail('Enter a valid mobile number or leave it blank.');
    if (family.length > 2000) fail('Family list is too long.');
    const issued = profile(db,holder,month).issued;
    const allotted = Object.fromEntries(items.map((item) => {
      const amount = quantity(data.allotted[item]);
      if (amount < issued[item]) fail(item + ' allotment cannot be negative or lower than the amount already issued.');
      return [item,amount];
    }));
    Object.assign(holder,{name,rc,mobile,family,kyc:data.kyc === true});
    holder.schemes={...holder.schemes,[month]:scheme};
    if (!holder.scheme || month>=db.month) holder.scheme=scheme;
    holder.allotments[month] = allotted;
    if (!data.id) db.holders.push(holder);
    return holder.id;
  }

  function adjust(db,data,staff) {
    const item = data.item;
    if (!items.includes(item)) fail('Choose an item.');
    const amount = quantity(data.kg);
    const scheme=stockScheme(data.scheme,true);
    if (!amount || balances(db,scheme)[item] + amount < 0) fail('Enter a nonzero adjustment that leaves stock at or above zero.');
    move(db,item,amount,stamp().slice(0,7),'Adjustment',field(data.reason,'Adjustment reason',500),staff.id,scheme);
  }

  function sales(db, property, filter, includeReversed = true) {
    const periodOf = {
      day: (visit) => visit.stamp.slice(0,10),
      salesMonth: (visit) => visit.stamp.slice(0,7),
    }[property];
    return db.visits.slice().reverse().filter((visit) => !filter || periodOf(visit) === filter)
      .flatMap(visit=>(includeReversed ? visit.lines : activeLines(visit)).map(line=>{
        const correction=line.reversal;
        const reversed=Boolean(visit.reversed || correction);
        return [visit.stamp.slice(0,10),visit.month,visit.id,visit.holder,visit.name,visit.rc,line.item,line.grams/1000,
          line.status,visit.staff,visit.staffName,visit.stamp.slice(11,19),reversed?'Yes':'No',
          correction?.by || visit.reversedBy || '',correction?.reason || visit.reason || '',
          correction?.when || visit.reversed || '',visit.scheme || 'Unassigned'];
      }));
  }

  function summary(db,month) {
    const total = emptyAmounts();
    const used = emptyAmounts();
    for (const holder of db.holders) {
      const card = profile(db,holder,month);
      for (const item of items) {
        total[item] += card.allotted[item];
        used[item] += card.issued[item];
      }
    }
    return items.map((item) => [month,item,total[item]/1000,used[item]/1000,(total[item]-used[item])/1000]);
  }

  function ledgerRows(db) {
    const running = Object.fromEntries(stockSchemes.map(scheme=>[scheme,emptyAmounts()]));
    return db.ledger.map((row) => {
      const scheme=row.scheme || 'Unassigned';
      running[scheme][row.item] += row.grams;
      return [row.stamp,row.month,row.item,row.kind,row.grams/1000,running[scheme][row.item]/1000,row.reference,row.staff,scheme];
    }).reverse();
  }

  function excel() {
    if (!window.XLSX) fail('The Excel reader could not load. Reload the demo and try again.');
    return window.XLSX;
  }

  function receiveStock(db,data,staff) {
    const month=monthValue(data.month);
    if (month>stamp().slice(0,7)) fail('Stock cannot be received for a future month.');
    const reference=field(data.reference,'Delivery reference',80).toUpperCase();
    const scheme=stockScheme(data.scheme);
    const amounts={};
    for (const item of Object.keys(schemeRates[scheme])) {
      const value=data.amounts?.[item];
      if (value==null || value==='') continue;
      const grams=quantity(value);
      if (grams<0) fail('Received quantities must be positive.');
      if (grams) amounts[item]=grams;
    }
    if (!Object.keys(amounts).length) fail('Enter at least one positive quantity.');
    return applyReceipts(db,[{month,reference,scheme,amounts}],staff,false);
  }

  function allocateStock(db,data,staff) {
    const scheme=stockScheme(data.scheme);
    const item=stockItem(data.item);
    const grams=quantity(data.kg);
    const reference=field(data.reference,'Transfer reference',80).toUpperCase();
    const prior=db.ledger.find(row=>row.kind==='Allocated' && row.reference===reference);
    if (prior) {
      if (prior.item===item && prior.scheme===scheme && prior.grams===grams) return;
      fail('That transfer reference already exists.');
    }
    if (!item || grams<=0 || grams>balances(db,'Unassigned')[item]) fail('Enter a positive quantity within unassigned stock.');
    const month=stamp().slice(0,7);
    move(db,item,-grams,month,'Allocated out',reference,staff.id);
    move(db,item,grams,month,'Allocated',reference,staff.id,scheme);
  }

  function requireStaff(db){return db.staff[0]}
  const staffInfo = ({password,...staff}) => staff;
  const adminPaths = new Set(['staff','holders/save','sales/reverse','sales/reset','stock/adjust','stock/import','holders/monthly','stock/receipt','stock/allocate']);

  async function request(path,data) {
    const url = new URL(path,'https://demo.invalid/');
    const action = url.pathname.slice(1);
    const db = read();
    const today = stamp().slice(0,10);
    const day = url.searchParams.get('day') || today;
    const month = url.searchParams.get('month') || today.slice(0,7);
    const staff=requireStaff(db);
    if(data){
      if(action==='sales/reset')return mutate(current=>resetMonth(current,data,staff));
          const handlers = {'holders/save':saveHolder,sales:issue,'sales/reverse':reverse,'stock/adjust':adjust,'stock/receipt':receiveStock,'stock/allocate':allocateStock};
      if (!handlers[action]) fail('Action is unavailable.',404);
      return mutate((current) => {
        const result=handlers[action](current,data,requireStaff(current,adminPaths.has(action)));
        return action==='sales/reverse'?{ok:true,...result}:{id:result,ok:true};
      });
    }
    if (action === 'session') return {staff:staffInfo(staff),today,items,month:shop ? db.month : today.slice(0,7)};
    if (action === 'dashboard') return {stock:balances(db),stockByScheme:stockBalances(db),count:db.holders.length,recent:sales(db,'day',today).filter(row=>row[12]==='No').slice(0,10)};
    if (action === 'holder') {
      const holder=profile(db,findHolder(db,url.searchParams.get('key')),monthValue(month));
      return {holder,stock:balances(db,holder.scheme)};
    }
    if (action === 'holders') {
      const term = (url.searchParams.get('q') || '').trim().toLowerCase();
      return {rows:db.holders.filter((row) => [row.id,row.rc,row.name,row.mobile,row.family].some((value) =>
        value.toLowerCase().includes(term))).sort((a,b) => a.name.localeCompare(b.name,undefined,{numeric:true}))
        .map(row=>({...row,familyCoverage:familyCoverage(row)}))};
    }
    if (action === 'sales/reset') return resetPlan(db,month);
    if (action === 'reports') return {columns:salesColumns,daily:sales(db,'day',day),monthly:sales(db,'salesMonth',month),summary:summary(db,month)};
    if (action === 'ledger') return {columns:ledgerColumns,rows:ledgerRows(db),stockByScheme:stockBalances(db)};
    if (action === 'staff') return {rows:db.staff.map(staffInfo)};
    fail('Page is unavailable.',404);
  }

  function qr(key) {
    const db = read();
    requireStaff(db);
    if (!window.qrcode) fail('The QR generator could not load. Reload the demo and try again.');
    const code = window.qrcode(0,'M');
    const holder = findHolder(db,key);
    code.addData('STOCKROOM:' + (holder.token || holder.id));
    code.make();
    return code.createDataURL(6,24);
  }

  function exportFile(kind,{day,month,includeReversed=false}) {
    const db = read();
    requireStaff(db,true);
    const library = excel();
    const workbook = library.utils.book_new();
    function add(name,header,rows) {
      const worksheet = library.utils.aoa_to_sheet([header,...rows]);
      worksheet['!cols'] = header.map((label) => ({wch:Math.max(label.length + 4,17)}));
      worksheet['!autofilter'] = {ref:worksheet['!ref']};
      library.utils.book_append_sheet(workbook,worksheet,name);
    }
    if (kind === 'template') {
      const currentMonth = stamp().slice(0,7);
      add('Monthly Stock',receiptColumns,['PHH','AAY'].flatMap(scheme=>Object.keys(schemeRates[scheme]).map(item=>
        [currentMonth,'RECEIPT-'+currentMonth+'-01',item,null,scheme])));
      return library.writeFile(workbook,'Monthly_Stock_Template.xlsx');
    }
    if (kind === 'daily' || kind === 'monthly') {
      const daily=kind==='daily';
      add(daily?'Daily Sales':'Monthly Sales',salesColumns,sales(db,daily?'day':'salesMonth',daily?day:month,includeReversed));
      return library.writeFile(workbook,(daily?'Daily_Sales_':'Monthly_Sales_')+(daily?day:month)+'.xlsx');
    }
    add('Stock Balance',['Scheme','Item','Available kg'],Object.entries(stockBalances(db)).flatMap(([scheme,stock])=>Object.entries(stock).map(([item,g])=>[scheme,item,g/1000])));
    add('All Sales',salesColumns,sales(db,'day','',includeReversed));
    add('Daily Sales',salesColumns,sales(db,'day',day,includeReversed));
    add('Monthly Sales',salesColumns,sales(db,'salesMonth',month,includeReversed));
    add('Monthly Totals',summaryColumns,summary(db,month));
    add('Cardholders',['Cardholder ID','Name','RC Number','Mobile','Registered Members','Names on File',
      'Names Missing','Extra Names','Names','KYC'],db.holders.map(row=>{
      const coverage=familyCoverage(row);
      return [row.id,row.name,row.rc,row.mobile,coverage.registered,coverage.names.length,coverage.missing,
        coverage.extra,coverage.names.join('\n'),row.kyc?'Done':'Pending'];
    }));
    add('Allotments',['Month','Cardholder ID','Name','Item','Allotted kg','Issued kg','Pending kg'],db.holders.flatMap((row) =>
      Object.entries(row.allotments).flatMap(([period,allotment]) => {
        const {issued} = profile(db,row,period);
        return items.map((item) => [period,row.id,row.name,item,allotment[item]/1000,
          issued[item]/1000,(allotment[item]-issued[item])/1000]);
      })));
    add('Stock Ledger',ledgerColumns,ledgerRows(db));
    return library.writeFile(workbook,shop ? 'Ration_Stockroom.xlsx' : 'Ration_Stockroom_Demo.xlsx');
  }

  window.stockroomDemo = {request,qr,exportFile,shop};
})();
