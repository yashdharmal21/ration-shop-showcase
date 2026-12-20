'use strict';

const $ = (selector) => document.querySelector(selector);
const state = {page: 'overview', staff: null, today: '', day: '', month: '', key: '', camera: null, showReversed:false, view: 0};
const content = $('#content');
const modal = $('#modal');
const number = new Intl.NumberFormat('en-IN', {maximumFractionDigits: 3});
const kg = (grams) => number.format(grams / 1000);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));
const admin = () => state.staff?.role === 'admin';
const query = (options) => new URLSearchParams(options).toString();
let toastTimer;

const familyStatus = ({names,missing,extra}) => {
  if (extra) return names.length + ' listed · ' + extra + ' extra';
  if (missing) return names.length + ' listed · ' + missing + ' missing';
  return names.length + ' listed';
};

function memberDetails(coverage) {
  const list = coverage.names.length
    ? '<ul class="member-names">' + coverage.names.map(name=>'<li>'+esc(name)+'</li>').join('') + '</ul>'
    : '<p>No member names are on file for this card.</p>';
  const notice = coverage.extra
    ? '<p class="notice warning">The name list has '+esc(coverage.extra)+' more entries than the register. Review the family list.</p>'
    : coverage.missing
      ? '<p class="notice warning">Names are missing for '+esc(coverage.missing)+' registered ' +
        (coverage.missing===1?'member.':'members.')+'</p>'
      : '';
  return '<details open><summary>Family names · '+esc(coverage.names.length)+' listed / '+
    esc(coverage.registered)+' registered</summary>'+list+notice+'</details>';
}

function toast(message, error = false) {
  const element = $('#toast');
  element.textContent = message;
  element.className = error ? 'toast error' : 'toast';
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 4800);
}

async function api(path, data) {
  try {
    return await window.stockroomDemo.request(path, data);
  } catch (error) {
    if (error.status === 401 && path !== 'login' && state.staff) showLogin();
    throw error;
  }
}

function showLogin() {
  if (modal.open) modal.close();
  state.staff = null;
  state.key = '';
  state.view++;
  content.innerHTML = '';
  $('#workspace').hidden = true;
  $('#login').hidden = false;
}

async function session() {
  const result = await api('session');
  state.staff = result.staff;
  state.today = result.today;
  state.day = result.today;
  state.month = result.month || result.today.slice(0, 7);
  state.items = result.items;
  $('#staff-name').textContent = state.staff.name;
  $('#staff-role').textContent = state.staff.role;
  $('#today').textContent = new Intl.DateTimeFormat('en-IN', {dateStyle:'long', timeZone:'Asia/Kolkata'})
    .format(new Date(state.today + 'T12:00:00+05:30'));
  document.querySelectorAll('[data-admin]').forEach((element) => { element.hidden = !admin(); });
  $('#login').hidden = true;
  $('#workspace').hidden = false;
  await navigate('overview');
}

function heading(title, description, action = '') {
  return '<header class="heading"><div><h1>' + esc(title) + '</h1><p>' + esc(description) +
    '</p></div>' + action + '</header>';
}

function sheet(headers, rows, options = {}) {
  if (!rows.length) return '<p class="empty">' + esc(options.empty || 'No records for this selection.') + '</p>';
  const head = headers.map((label) => '<th scope="col">' + esc(label) + '</th>').join('');
  const body = rows.map((row) => '<tr>' + row.map((cell, index) =>
    '<td>' + (options.html?.includes(index) ? cell : esc(cell)) + '</td>').join('') + '</tr>').join('');
  const label = options.label ? ' role="region" aria-label="' + esc(options.label) + '"' : '';
  return '<div class="sheet" tabindex="0"' + label + '><table><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>';
}

function pill(text, warning = false) {
  return '<span class="pill' + (warning ? ' warn' : '') + '">' + esc(text) + '</span>';
}

function bind(selector, event, fn) {
  const element = $(selector);
  if (element) element.addEventListener(event, fn);
}

function formAction(form, action) {
  const button = form.querySelector('button[type=submit], button:not([type])');
  return async (event) => {
    event.preventDefault();
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
      await action(new FormData(form));
    } catch (error) {
      const field = form.querySelector('.form-error');
      if (field) field.textContent = error.message;
      else toast(error.message, true);
    } finally {
      if (button) button.disabled = false;
    }
  };
}

function showModal(title, markup) {
  if (modal.open) {
    if (state.camera) state.camera.getTracks().forEach((track) => track.stop());
    state.camera = null;
  }
  $('#modal-body').innerHTML = '<div class="section-head"><h2>' + esc(title) +
    '</h2><button type="button" id="close-modal" aria-label="Close dialog">×</button></div>' + markup;
  if (!modal.open) modal.showModal();
  bind('#close-modal', 'click', () => modal.close());
}

modal.addEventListener('close', () => {
  if (state.camera) state.camera.getTracks().forEach((track) => track.stop());
  state.camera = null;
  $('#modal-body').replaceChildren();
});

async function navigate(page) {
  if (!state.staff || (page === 'staff' && !admin())) return;
  window.scrollTo(0,0);state.page = page;
  const version = ++state.view;
  document.querySelectorAll('[data-page]').forEach((element) => {
    if (element.dataset.page === page) element.setAttribute('aria-current', 'page');
    else element.removeAttribute('aria-current');
  });
  content.innerHTML = '<p>Loading…</p>';
  try {
    await ({overview, issuePage, holders, stock, reports, staffPage})[
      {issue:'issuePage',staff:'staffPage'}[page] || page](version);
  } catch (error) {
    if (state.view === version) content.innerHTML = '<p class="notice warning">' + esc(error.message) + '</p>';
  }
}

const schemeItems={PHH:['Rice','Jowar'],AAY:['Rice','Jowar','Sugar']};
const schemeName=(scheme)=>({PHH:'PHH',AAY:'Antyodaya (AAY)',Other:'Other scheme',Unassigned:'Unassigned'})[scheme] || 'Unassigned';
const schemeOptions=(selected='',extra=[])=>['PHH','AAY',...extra].map(scheme=>
  '<option value="'+scheme+'"'+(selected===scheme?' selected':'')+'>'+schemeName(scheme)+'</option>').join('');

function stockSections(balances) {
  return Object.entries(balances).filter(([scheme,stock])=>scheme!=='Unassigned' || Object.values(stock).some(Boolean))
    .map(([scheme,stock])=>'<section class="panel"><h2>'+schemeName(scheme)+' stock</h2>'+
      cards(stock,[...new Set([...(schemeItems[scheme] || []),...state.items.filter(item=>stock[item])])])+'</section>').join('');
}

function cards(stock,items=state.items) {
  return '<div class="cards">' + items.map((item) =>
    '<article class="tile"><h3>' + esc(item) + '</h3><strong>' + kg(stock[item]) +
    ' <small>kg available</small></strong></article>').join('') + '</div>';
}

async function overview(version) {
  const result = await api('dashboard');
  if (state.view !== version) return;
  content.innerHTML = heading('Stock overview', 'Try Issue ration and search for 0008 to see a partial collection.',
    '<button class="primary" id="overview-issue">Issue ration</button>') + (result.stockByScheme ? stockSections(result.stockByScheme) : cards(result.stock)) +
    '<section class="panel"><div class="section-head"><h2>Recent distribution</h2><span class="muted">' +
    number.format(result.count) + ' cardholders</span></div>' +
    sheet(['Cardholder', 'Item', 'Issued kg', 'Outcome', 'Sold by'],
      result.recent.map((row) => [row[4], row[6], row[7], row[12] === 'Yes' ? 'Reversed' : row[8], row[10]])) + '</section>';
  bind('#overview-issue', 'click', () => navigate('issue'));
}

function holders(version) {
  content.innerHTML = heading('Cardholders', 'Look up household records, print QR codes and review allotments.',
    admin() ? '<div class="actions">' + (window.stockroomDemo.shop ?
      '<button id="import-register">Import current register</button>' : '') +
      '<button class="primary" id="new-holder">Add cardholder</button></div>' : '') +
    '<section class="panel"><div class="controls holder-controls"><label>Search cardholders<input id="holder-filter" type="search" ' +
    'placeholder="Name, RC number, mobile or cardholder ID"></label>' +
    '<label>Family names<select id="name-filter"><option value="">All households</option>' +
    '<option value="missing">Missing names</option><option value="extra">Extra names listed</option>' +
    '<option value="complete">Complete name list</option></select></label></div><div id="holder-sheet"></div></section>';
  let sequence = 0;
  let delay;
  const load = async () => {
    const index = ++sequence;
    const filter = $('#holder-filter').value;
    const {rows} = await api('holders?' + query({q: filter}));
    if (state.view !== version || index !== sequence) return;
    const status=$('#name-filter').value;
    const visible=rows.filter(({familyCoverage:c})=>!status ||
      (status==='complete' ? !c.missing && !c.extra : c[status]>0));
    $('#holder-sheet').innerHTML = sheet(['Cardholder ID','Name','RC number','Scheme','Registered members','Names on file','Mobile','KYC','Record'],
      visible.map((row) => [row.id,row.name,row.rc,schemeName(row.scheme),row.familyCoverage.registered,
        familyStatus(row.familyCoverage),row.mobile || '—',
        pill(row.kyc ? 'Done' : 'Pending', !row.kyc),
        '<button data-open="' + esc(row.id) + '">Open</button>']), {html:[7,8],label:'Cardholders table'});
  };
  bind('#holder-filter', 'input', () => {
    clearTimeout(delay);
    delay = setTimeout(() => {
      if (state.view === version) load().catch((error) => toast(error.message, true));
    }, 180);
  });
  bind('#name-filter','change',()=>load().catch(error=>toast(error.message,true)));
  bind('#holder-sheet', 'click', (event) => {
    const button = event.target.closest('[data-open]');
    if (button) {
      state.key = button.dataset.open;
      navigate('issue');
    }
  });
  bind('#new-holder', 'click', () => editHolder(null));
  bind('#import-register', 'click', importRegister);
  return load();
}

function importRegister() {
  showModal('Import current register', '<p>Choose the allocation month. The app reads only that month’s commodity columns.</p>' +
    '<p><a class="allotment-link" href="https://epos.mahafood.gov.in/KeyRegCards_Interface" target="_blank" rel="noopener noreferrer">Download allotment sheet on MahaFood <span aria-hidden="true">↗</span><span class="sr-only"> (opens in a new tab)</span></a></p>' +
    '<form id="register-import"><label>Register workbook<input type="file" name="file" accept=".xlsx" required></label>' +
    '<label>Allotment month<input type="month" name="month" required value="' + esc(state.month) + '"></label>' +
    '<label>Import method<select name="mode"><option value="workbook">Use workbook allotments</option>' +
    '<option value="rates">Calculate from scheme rates and keep sugar eligibility</option>' +
    '<option value="classify">Update schemes only</option></select></label>' +
    '<p class="form-error" role="alert"></p><button class="primary">Preview</button></form>');
  const form = $('#register-import');
  form.addEventListener('submit', formAction(form, async (data) => {
    const endpoint = 'holders/monthly?' + query({month:data.get('month'),mode:data.get('mode')});
    const file = data.get('file');
    const result = await api(endpoint + '&preview=1',file);
    showModal('Review register', '<p>' + esc(result.count) + ' cards · ' + esc(result.added) + ' new · ' +
      esc(result.month) + '</p><p>PHH '+esc(result.schemes?.PHH || 0)+' · Antyodaya '+esc(result.schemes?.AAY || 0)+
      ' · Other '+esc(result.schemes?.Other || 0)+'</p><p>Items: ' + esc(result.items.join(', ') || 'None') + '</p>' +
      '<form id="register-apply"><p class="form-error" role="alert"></p><button class="primary">Apply import</button></form>');
    const apply = $('#register-apply');
    apply.addEventListener('submit', formAction(apply, async () => {
      await api(endpoint,file);
      state.month = result.month;
      modal.close();
      toast('Shop register updated.');
      await navigate('holders');
    }));
  }));
}

function editHolder(card) {
  const row = card || {id:'',name:'',rc:'',mobile:'',family:'',kyc:false,allotted:{}};
  const inputs = [
    ['name','Cardholder name',row.name,true], ['rc','RC number',row.rc,true], ['mobile','Mobile number',row.mobile,false],
  ].map(([key,label,value,required]) => '<label>' + label + '<input name="' + key + '" value="' +
    esc(value) + '"' + (required ? ' required' : '') + '></label>').join('');
  showModal(card ? 'Edit cardholder' : 'Add cardholder', '<form id="edit-holder"><div class="field-grid">' + inputs +
    '</div><label>Ration scheme<select name="scheme">'+schemeOptions(row.scheme || 'Unassigned',['Other','Unassigned'])+
    '</select></label><label>Family members, one name per line<textarea name="family">' + esc(row.family) +
    '</textarea></label><label class="inline"><input name="kyc" type="checkbox"' + (row.kyc ? ' checked' : '') +
    '> KYC done</label><h3>Allotment for ' + esc(state.month) + '</h3><div class="field-grid">' +
    state.items.map((item) => '<label>' + item + ' (kg)<input name="' + item +
      '" type="number" step=".001" min="0" required value="' + (row.allotted[item] || 0) / 1000 + '"></label>').join('') +
    '</div><p class="form-error" role="alert"></p><button class="primary">Save cardholder</button></form>');
  const form = $('#edit-holder');
  form.addEventListener('submit', formAction(form, async (data) => {
    const result = await api('holders/save', {id:row.id, name:data.get('name'), rc:data.get('rc'),
      mobile:data.get('mobile'), scheme:data.get('scheme'), family:data.get('family'), kyc:data.has('kyc'), month:state.month,
      allotted:Object.fromEntries(state.items.map((item) => [item,data.get(item)]))});
    state.key = result.id;
    modal.close();
    toast('Cardholder saved.');
    await navigate('issue');
  }));
}

async function issuePage(version) {
  content.innerHTML = heading('Issue ration', 'Search by name or RC number, or scan a household QR code.') +
    '<section class="panel"><form id="lookup" class="controls issue-lookup"><label>Name, RC number or cardholder ID' +
    '<input name="key" type="search" autocomplete="off" enterkeyhint="search" required placeholder="First name or last few RC digits" value="' +
    esc(state.key.startsWith('STOCKROOM:') ? '' : state.key) + '"></label><label>Allotment month<input type="month" id="issue-month" value="' +
    esc(state.month) + '" required></label><div class="actions"><button class="primary">Find cardholder</button>' +
    '<button type="button" id="scan">Scan QR</button></div></form><div id="issue-matches">' +
    '<p id="issue-search-status" role="status"></p><ul class="issue-matches" aria-label="Matching cardholders" hidden></ul></div>' +
    '<p id="lookup-error" class="form-error" role="alert"></p></section>' +
    '<div id="issue-detail"></div>';
  const input = $('#lookup input[name=key]');
  const results = $('#issue-matches ul');
  const status = $('#issue-search-status');
  const errorMessage = $('#lookup-error');
  const detail = $('#issue-detail');
  let timer;
  let searchVersion = 0;
  const open = (key) => {
    state.key = key;
    navigate('issue');
  };
  const search = async (submit = false) => {
    clearTimeout(timer);
    if (state.view !== version) return;
    const request = ++searchVersion;
    const term = input.value.trim();
    results.hidden = true;
    results.replaceChildren();
    status.textContent = '';
    errorMessage.textContent = '';
    if (!term) return;
    if (submit && (term === state.key || term.startsWith('STOCKROOM:'))) {
      open(term);
      return;
    }
    status.textContent = 'Searching…';
    try {
      const {rows} = await api('holders?' + query({q:term}));
      if (state.view !== version || searchVersion !== request) return;
      const needle = term.toLowerCase();
      const exact = ({rc,id}) => rc.toLowerCase() === needle || id.toLowerCase() === needle;
      const exactMatch = rows.find(exact);
      if (submit && exactMatch) {
        open(exactMatch.id);
        return;
      }
      const rank = (row) => exact(row) ? 0 : row.rc.endsWith(needle) ? 1 : 2;
      rows.sort((a,b) => rank(a) - rank(b));
      status.textContent = rows.length ? number.format(rows.length) + (rows.length === 1 ? ' match' : ' matches') : 'No matching cardholders.';
      results.innerHTML = rows.map((row) => '<li><button type="button" data-issue-holder="' + esc(row.id) +
        '"><strong>' + esc(row.name) + '</strong><span>RC ' + esc(row.rc) + ' · ' + esc(row.id) +
        '</span></button></li>').join('');
      results.hidden = !rows.length;
    } catch (error) {
      if (state.view !== version || searchVersion !== request) return;
      status.textContent = '';
      errorMessage.textContent = error.message;
    }
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    ++searchVersion;
    state.key = '';
    detail.replaceChildren();
    results.hidden = true;
    status.textContent = '';
    errorMessage.textContent = '';
    if (input.value.trim()) timer = setTimeout(() => search(), 160);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' || results.hidden) return;
    event.preventDefault();
    results.querySelector('button')?.focus();
  });
  results.addEventListener('click', (event) => {
    const button = event.target.closest('[data-issue-holder]');
    if (button) open(button.dataset.issueHolder);
  });
  bind('#issue-month', 'change', (event) => {
    if (event.target.value) {
      state.month = event.target.value;
      if (state.key) navigate('issue');
    } else event.target.value = state.month;
  });
  bind('#lookup', 'submit', (event) => {
    event.preventDefault();
    search(true);
  });
  bind('#scan', 'click', scanQR);
  const selected = state.key;
  if (!selected) return;
  let result;
  try {
    result = await api('holder?' + query({key:selected, month:state.month}));
  } catch (error) {
    if (state.view === version && state.key === selected) errorMessage.textContent = error.message;
    return;
  }
  if (state.view !== version || state.key !== selected) return;
  const card = result.holder;
  state.key = card.id;
  input.value = card.id;
  detail.innerHTML = '<section class="panel"><div class="section-head"><div><h2>' + esc(card.name) +
    '</h2><p>' + esc(card.id) + ' · ' + esc(card.rc) + ' · ' + esc(schemeName(card.scheme)) + (card.mobile ? ' · ' + esc(card.mobile) : '') +
    '</p></div><div class="actions">' + pill(card.kyc ? 'KYC done' : 'KYC pending', !card.kyc) +
    '<button id="show-qr">Show QR</button>' + (admin() ? '<button id="modify-holder">Edit details and allotment</button>' : '') +
    '</div></div>' + memberDetails(card.familyCoverage) +
    '<form id="issue-form"><div class="section-head"><h3>Allotment for ' + esc(state.month) + '</h3><span class="muted">Quantities in kg</span></div>' +
    sheet(['Item','Allotted','Already issued','Pending','In stock','Outcome','Issue kg'],
      state.items.map((item) => {
        const pending = card.allotted[item] - card.issued[item];
        const maximum = Math.min(pending, result.stock[item]) / 1000;
        const select = '<select name="' + item + '-status" aria-label="' + item + ' outcome"' +
          (pending <= 0 ? ' disabled' : '') + '><option value="skip">Skip</option><option value="sell"' +
          (maximum <= 0 ? ' disabled' : '') + '>Issue quantity</option><option value="declined">Customer declined</option>' +
          '<option value="unavailable">Out of stock</option></select>';
        const input = '<input name="' + item + '-kg" aria-label="' + item + ' issue kilograms" type="number" step=".001" min=".001" max="' +
          maximum + '" value="' + (maximum || '') + '" disabled>';
        return [item, kg(card.allotted[item]), kg(card.issued[item]), kg(pending), kg(result.stock[item]), select, input];
      }), {html:[5,6]}) +
    '<p class="form-error" role="alert"></p><div class="actions"><button class="primary" type="submit">Review transaction</button></div></form></section>';
  bind('#show-qr', 'click', () => {
    try {
      const qr = window.stockroomDemo.qr(card.id);
      showModal(card.name, '<p>' + esc(card.id) + ' · ' + esc(card.rc) +
        '</p><img class="qr" alt="QR code for ' + esc(card.id) + '" src="' + esc(qr) +
        '"><a class="button" href="' + esc(qr) + '" download="' + esc(card.id) +
        '.gif">Download printable QR</a>');
    } catch (error) {
      toast(error.message, true);
    }
  });
  bind('#modify-holder', 'click', () => editHolder(card));
  const form = $('#issue-form');
  for (const item of state.items) {
    form.elements[item + '-status'].addEventListener('change', (event) => {
      form.elements[item + '-kg'].disabled = event.target.value !== 'sell';
      form.elements[item + '-kg'].required = event.target.value === 'sell';
    });
  }
  let requestId = crypto.randomUUID();
  let previous = '';
  form.addEventListener('submit', formAction(form, (data) => {
    const lines = Object.fromEntries(state.items.map((item) => [item,
      {status:data.get(item + '-status') || 'skip', kg:data.get(item + '-kg')}]));
    const selected = Object.entries(lines).filter(([, value]) => value.status !== 'skip');
    if (!selected.length) throw new Error('Choose an outcome for at least one item.');
    const signature = JSON.stringify(lines);
    if (signature !== previous) requestId = crypto.randomUUID();
    previous = signature;
    const labels = {sell:'Issue',declined:'Customer declined',unavailable:'Out of stock'};
    showModal('Confirm ration issue', (!card.kyc ? '<p class="notice warning" role="alert">KYC is pending. You can continue with this issue.</p>' : '') +
      '<p>' + esc(card.name) + ' · ' + esc(state.month) + '</p>' +
      sheet(['Item','Outcome','Issue kg'],selected.map(([item,line]) => [item,labels[line.status],line.kg || 0])) +
      '<form id="confirm-issue"><p class="form-error" role="alert"></p><button class="primary">Confirm sale</button></form>');
    const confirm = $('#confirm-issue');
    confirm.addEventListener('submit', formAction(confirm, async () => {
      await api('sales', {request_id:requestId, holder:card.id, month:state.month, lines});
      modal.close();
      toast('Transaction saved. Sales sheets updated.');
      await navigate('issue');
    }));
  }));
}

async function scanQR() {
  showModal('Scan cardholder QR', '<p id="camera-note">Allow camera access when your browser asks.</p>' +
    '<video id="camera" playsinline muted></video>');
  const video = $('#camera');
  const note = $('#camera-note');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires HTTPS or localhost. You can enter the cardholder ID manually.');
    let detector;
    if ('BarcodeDetector' in window) {
      try {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        if (supported.includes('qr_code')) detector = new window.BarcodeDetector({formats:['qr_code']});
      } catch { /* The JavaScript decoder can also read camera frames. */ }
    }
    if (!detector && !window.jsQR) throw new Error('The QR reader could not load. Use a supported browser or enter the cardholder ID manually.');
    const stream = await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
    if (!video.isConnected) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    state.camera = stream;
    video.srcObject = stream;
    await video.play();
    note.textContent = 'Point the camera at the cardholder’s QR code.';
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', {willReadFrequently:true});
    while (modal.open && state.camera === stream && video.isConnected) {
      let value;
      if (video.videoWidth) {
        if (detector) value = (await detector.detect(video))[0]?.rawValue;
        else {
          canvas.width = Math.min(video.videoWidth, 640);
          canvas.height = Math.round(video.videoHeight * canvas.width / video.videoWidth);
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const frame = context.getImageData(0, 0, canvas.width, canvas.height);
          value = window.jsQR(frame.data, frame.width, frame.height, {inversionAttempts:'dontInvert'})?.data;
        }
      }
      if (value?.startsWith('STOCKROOM:') && state.camera === stream && video.isConnected) {
        state.key = value;
        modal.close();
        await navigate('issue');
        return;
      }
      if (value && !value.startsWith('STOCKROOM:')) note.textContent = 'This QR code is not a Stockroom card. Try the cardholder QR.';
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  } catch (error) {
    if (!video.isConnected) return;
    if (state.camera) state.camera.getTracks().forEach((track) => track.stop());
    state.camera = null;
    video.hidden = true;
    note.textContent = error.name === 'NotAllowedError' ?
      'Camera permission was denied. Allow camera access in browser settings or enter the cardholder ID manually.' :
      error.name === 'NotFoundError' ? 'No camera was found. Enter the cardholder ID manually.' : error.message;
  }
}

async function stock(version) {
  const result = await api('ledger');
  if (state.view !== version) return;
  content.innerHTML = heading('Stock ledger', 'Review stock received, issued and adjusted in kilograms.',
    admin() ? '<button class="primary" id="import-stock">Import monthly Excel</button>' : '') +
    (result.stockByScheme ? stockSections(result.stockByScheme) : '') +
    (admin() ? '<div class="scheme-receipts">'+Object.keys(schemeItems).map(receiveForm).join('')+'</div>' : '') +
    '<section class="panel"><div class="section-head"><h2>Stock movements</h2>' +
    (admin() ? '<div class="actions"><button id="download-template">Download template</button>' +
      '<button id="adjust-stock">Adjust stock</button>'+
      (Object.values(result.stockByScheme?.Unassigned || {}).some((grams)=>grams>0)?
        '<button id="allocate-stock">Assign older stock</button>':'')+'</div>' : '') +
    '</div>' + sheet(result.columns,result.rows) + '</section>';
  document.querySelectorAll('[data-receive]').forEach(form=>form.addEventListener('submit',formAction(form,async data=>{
    const scheme=form.dataset.receive;
    const result=await api('stock/receipt',{
      scheme,month:data.get('month'),reference:data.get('reference'),
      amounts:Object.fromEntries(schemeItems[scheme].map(item=>[item,data.get(item)])),
    });
    toast(result.rows?.some(row=>row[4]==='Already imported')?'This receipt was already recorded.':'Stock receipt recorded.');
    await navigate('stock');
  })));
  bind('#allocate-stock','click',()=>{
    showModal('Assign older stock','<p>Move stock from Unassigned into a scheme without creating a second receipt.</p>'+
      '<form id="allocate"><label>Send to<select name="scheme">'+schemeOptions()+'</select></label>'+
      '<label>Item<select name="item">'+state.items.map(item=>'<option>'+item+'</option>').join('')+'</select></label>'+
      '<label>Quantity (kg)<input name="kg" type="number" min=".001" step=".001" required></label>'+
      '<label>Transfer reference<input name="reference" type="text" maxlength="80" required></label>'+
      '<p class="form-error" role="alert"></p><button class="primary">Assign stock</button></form>');
    const form=$('#allocate');
    form.addEventListener('submit',formAction(form,async data=>{
      await api('stock/allocate',Object.fromEntries(data));
      modal.close();
      toast('Stock assigned.');
      await navigate('stock');
    }));
  });
  bind('#download-template', 'click', () => exportFile('template'));
  bind('#import-stock', 'click', () => {
    showModal('Import monthly stock', '<p>Upload the completed monthly template. Each delivery needs a reference.</p>' +
      '<form id="import"><label>Monthly stock workbook<input type="file" name="file" accept=".xlsx" required></label>' +
      '<p class="form-error" role="alert"></p><button class="primary">Preview import</button></form>');
    const form = $('#import');
    form.addEventListener('submit', formAction(form, async (data) => {
      const file = data.get('file');
      if (!file?.size) throw new Error('Choose a stock workbook.');
      const result = await api('stock/import?preview=1', file, true);
      showModal('Review monthly stock receipt',
        sheet(['Month','Reference','Item','Received kg','Status','Scheme'], result.rows) +
        '<form id="apply-import"><p class="form-error" role="alert"></p><button class="primary">Apply stock receipt</button></form>');
      const apply = $('#apply-import');
      apply.addEventListener('submit', formAction(apply, async () => {
        const result = await api('stock/import', file, true);
        modal.close();
        toast(result.rows.some((row) => row[4] === 'Imported') ? 'Monthly stock received.' : 'This delivery was already imported.');
        await navigate('stock');
      }));
    }));
  });
  bind('#adjust-stock', 'click', () => {
    showModal('Adjust stock', '<form id="adjust"><label>Scheme<select name="scheme">'+schemeOptions('', ['Unassigned'])+'</select></label><label>Item<select name="item">' +
      state.items.map((item) => '<option>' + item + '</option>').join('') +
      '</select></label><label>Adjustment in kg<input name="kg" type="number" step=".001" required></label>' +
      '<p>Use a negative quantity to reduce warehouse stock.</p><label>Reason<textarea name="reason" required></textarea></label>' +
      '<p class="form-error" role="alert"></p><button class="primary">Save adjustment</button></form>');
    const form = $('#adjust');
    form.addEventListener('submit', formAction(form, async (data) => {
      await api('stock/adjust', Object.fromEntries(data));
      modal.close();
      toast('Stock adjustment saved.');
      await navigate('stock');
    }));
  });
}

function receiveForm(scheme) {
  const items=schemeItems[scheme];
  const labels=items.map(item=>'<label>'+item+' (kg)<input name="'+item+'" inputmode="decimal" type="number" min="0" step=".001"></label>').join('');
  const rules=scheme==='PHH'?'Allowance per person: 3 kg rice and 2 kg jowar.':
    'Allowance per card: 20 kg rice and 15 kg jowar. Eligible cards get 1 kg sugar.';
  return '<section class="panel"><h2>'+schemeName(scheme)+' monthly receipt</h2><p>'+rules+
    '</p><form data-receive="'+scheme+'" class="receipt-form"><div class="field-grid">'+
    '<label>Stock month<input name="month" type="month" value="'+esc(state.month)+'" required></label>'+
    '<label>Delivery reference<input name="reference" type="text" maxlength="80" required></label>'+
    labels+'</div><p class="form-error" role="alert"></p><div class="actions"><button class="primary">Record '+schemeName(scheme)+' receipt</button></div></form></section>';
}

function salesDownload(kind,filters) {
  if (!admin()) return '';
  const text=kind==='daily'?'Download daily Excel':'Download monthly Excel';
  const url=window.stockroomDemo.workbookUrl?.(kind,filters);
  return url ? '<a class="button" href="'+esc(url)+'" download>'+text+'</a>' :
    '<button type="button" data-sales-export="'+kind+'">'+text+'</button>';
}

function undoSaleAction(row) {
  if (row[12]==='Yes') return '—';
  const visit=esc(row[2]);
  return '<div class="actions"><button data-reverse="'+visit+'" data-item="'+esc(row[6])+'">Undo item</button>'+
    '<button data-reverse="'+visit+'">Undo visit</button></div>';
}

function showSaleUndo(action,version) {
  const item=action.dataset.item;
  const title=item?'Undo '+item+'?':'Undo this visit?';
  const detail=item?'The logged quantity for this item returns to its original stock pool.':
    'Each quantity still active in this visit returns to its original stock pool.';
  showModal(title,'<p>'+detail+' The reversal is saved in the audit history.</p>'+
    '<form id="reverse"><label>Correction reason<textarea name="reason" maxlength="500" required></textarea></label>'+
    '<p class="form-error" role="alert"></p><button class="primary">Confirm reversal</button></form>');
  const form=$('#reverse');
  form.addEventListener('submit',formAction(form,async data=>{
    const result=await api('sales/reverse',{id:action.dataset.reverse,item,reason:data.get('reason')});
    modal.close();
    toast(result.lines?'Reversal saved. Stock and allotments updated.':'This entry was already reversed.');
    await updateReports(version);
  }));
}

async function showMonthReset(month,version) {
  const plan=await api('sales/reset?'+query({month}));
  if(state.view!==version || state.month!==month) return;
  const summary='<p>'+esc(plan.visits)+' active visits and '+esc(plan.lines)+' lines in '+esc(month)+' (IST).</p>';
  if(!plan.lines) {
    showModal('Reset monthly sales',summary);
    return;
  }
  const returns=plan.stock.length?sheet(['Scheme','Item','Stock to return (kg)'],
    plan.stock.map(line=>[schemeName(line.scheme),line.item,kg(line.grams)])):
    '<p>These entries have no issued quantities to return.</p>';
  showModal('Reset '+month+' sales?',summary+returns+
    '<p>This marks the selected month’s entries as reversed and restores pending allotments. Audit history stays available.</p>'+
    '<form id="reset-month"><label>Type '+esc(month)+' to confirm<input name="confirm" autocomplete="off" required></label>'+
    '<label>Correction reason<textarea name="reason" maxlength="500" required></textarea></label>'+
    '<p class="form-error" role="alert"></p><button class="primary">Confirm monthly reset</button></form>');
  const form=$('#reset-month');
  form.addEventListener('submit',formAction(form,async data=>{
    const applied=await api('sales/reset',{month,proof:plan.proof,...Object.fromEntries(data)});
    modal.close();
    toast(applied.visits+' visits reversed. Stock and allotments updated.');
    await updateReports(version);
  }));
}

async function updateReports(version) {
  if (state.view !== version) return;
  const wrapper = $('#report-tables');
  const request = Symbol();
  wrapper.latestRequest = request;
  const filters = {month:state.month, day:state.day};
  const result = await api('reports?' + query(filters));
  if (state.view !== version || wrapper.latestRequest !== request ||
      filters.month !== state.month || filters.day !== state.day) return;
  const downloadFilters = {...filters,includeReversed:state.showReversed};
  const signature = JSON.stringify([result,state.showReversed]);
  if (wrapper.reportSignature === signature) return;
  wrapper.reportSignature = signature;
  const columns = [...result.columns, ...(admin() ? ['Action'] : [])];
  const cells = (rows) => rows.filter(row=>state.showReversed || row[12]==='No')
    .map(row=>[...row,...(admin()?[undoSaleAction(row)]:[])]);
  const options = {html:admin() ? [result.columns.length] : [],empty:state.showReversed ?
    'No sales records for this selection.' : 'No active sales for this selection.'};
  const markup = '<section class="panel"><div class="section-head"><h2>Daily sales</h2><span class="muted">' +
    esc(state.day) + '</span>' + salesDownload('daily',downloadFilters) + '</div>' + sheet(columns,cells(result.daily),options) + '</section>' +
    '<section class="panel"><div class="section-head"><h2>Monthly sales</h2><span class="muted">' + esc(state.month) +
    '</span>' + salesDownload('monthly',downloadFilters) + (admin()?
      '<button data-reset-month="'+esc(filters.month)+'">Reset this month</button>':'') + '</div>' + sheet(columns,cells(result.monthly),options) + '</section>' +
    '<section class="panel"><h2>Allotment totals for ' + esc(state.month) + '</h2>' +
    sheet(['Month','Item','Allotted kg','Issued kg','Pending kg'], result.summary) + '</section>';
  wrapper.innerHTML = markup;
}

async function exportFile(kind) {
  try {
    await window.stockroomDemo.exportFile(kind, {day:state.day,month:state.month,includeReversed:state.showReversed});
  } catch (error) {
    toast(error.message, true);
  }
}

function reports(version) {
  content.innerHTML = heading('Sales sheets', 'Daily and monthly sales and outstanding household allotments.',
    admin() ? '<button class="primary" id="export">Download Excel</button>' : '') +
    '<div class="panel controls"><label>Sales day (IST)<input type="date" id="report-day" value="' + esc(state.day) +
    '"></label><label>Sales month (IST)<input type="month" id="report-month" value="' + esc(state.month) +
    '"></label><label class="inline"><input type="checkbox" id="report-audit"'+
    (state.showReversed?' checked':'')+'> Include reversed sales in lists and Excel</label></div><div id="report-tables" class="report-tables"></div>';
  bind('#export', 'click', () => exportFile('workbook'));
  const change = (key) => (event) => {
    if (event.target.value) {
      state[key] = event.target.value;
      updateReports(version).catch((error) => toast(error.message, true));
    } else event.target.value = state[key];
  };
  bind('#report-day', 'change', change('day'));
  bind('#report-month', 'change', change('month'));
  bind('#report-audit','change',event=>{
    state.showReversed=event.target.checked;
    updateReports(version).catch(error=>toast(error.message,true));
  });
  bind('#report-tables', 'click', (event) => {
    const reset=event.target.closest('[data-reset-month]');
    if (reset) {
      showMonthReset(reset.dataset.resetMonth,version).catch(error=>toast(error.message,true));
      return;
    }
    const download=event.target.closest('[data-sales-export]');
    if (download) {
      exportFile(download.dataset.salesExport);
      return;
    }
    const action = event.target.closest('[data-reverse]');
    if (action) showSaleUndo(action,version);
  });
  return updateReports(version);
}

async function staffPage(version) {
  const {rows} = await api('staff');
  if (state.view !== version) return;
  content.innerHTML = heading('Staff access', 'Manage individual sign-ins and operator permissions.',
    '<button class="primary" id="add-staff">Add staff</button>') +
    '<div class="panel" id="staff-sheet">' + sheet(['Staff ID','Name','Role','Status','Action'],
      rows.map((row) => [row.id,row.name,row.role,row.active ? 'Active' : 'Inactive',
        '<button data-staff="' + esc(row.id) + '">Edit</button>']), {html:[4]}) + '</div>';
  const edit = (record) => {
    const row = record || {id:'',name:'',role:'operator',active:true};
    showModal(record ? 'Edit staff member' : 'Add staff member', '<form id="edit-staff"><div class="field-grid">' +
      '<label>Staff ID<input name="id" required value="' + esc(row.id) + '"' + (record ? ' readonly' : '') + '></label>' +
      '<label>Name<input name="name" required value="' + esc(row.name) + '"></label></div>' +
      '<label>Role<select name="role"><option value="operator">Operator</option><option value="admin"' +
      (row.role === 'admin' ? ' selected' : '') + '>Admin</option></select></label>' +
      '<label>' + (record ? 'New password (optional)' : 'Password') +
      '<input name="password" type="password" autocomplete="new-password" minlength="12"' + (record ? '' : ' required') +
      '></label><label class="inline"><input name="active" type="checkbox"' + (row.active ? ' checked' : '') +
      '> Account active</label><p class="form-error" role="alert"></p><button class="primary">Save staff account</button></form>');
    const form = $('#edit-staff');
    form.addEventListener('submit', formAction(form, async (data) => {
      await api('staff', {...Object.fromEntries(data),active:data.has('active')});
      modal.close();
      toast('Staff account saved.');
      if (row.id === state.staff.id && data.get('password')) showLogin();
      else await navigate('staff');
    }));
  };
  bind('#add-staff', 'click', () => edit(null));
  bind('#staff-sheet', 'click', (event) => {
    const action = event.target.closest('[data-staff]');
    if (action) edit(rows.find((row) => row.id === action.dataset.staff));
  });
}

document.querySelectorAll('[data-page]').forEach((element) => {
  element.addEventListener('click', () => navigate(element.dataset.page));
});
bind('#logout','click',()=>location.reload());
session().catch(e=>{document.body.textContent=e.message});
