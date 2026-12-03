import { api } from '../api.js';
import { h, icon, setBusy, clear, alertBox } from '../ui.js';

const TIMES = ['Morning (8 am – 12 pm)', 'Afternoon (12 – 5 pm)', 'Evening (5 – 9 pm)', 'Night (after 9 pm)', 'Not sure'];
const HANDED = [
  { id: 'desk', label: 'I handed it to the Lost & Found desk', icon: 'desk' },
  { id: 'with_me', label: 'I still have it with me', icon: 'hand' },
  { id: 'security', label: 'I handed it to campus Security', icon: 'shield' },
  { id: 'left', label: 'I left it where I found it', icon: 'pin' },
];

function uuid() {
  return (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function renderReportForm(ctx, type) {
  const meta = ctx.state.meta;
  const lost = type === 'lost';
  const today = new Date();
  const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const minDate = iso(new Date(today.getTime() - 365 * 864e5));
  const clientKey = uuid(); // one key per form: double clicks cannot create two reports

  let draft = null;
  try {
    const d = JSON.parse(sessionStorage.getItem('gofind.draft') || 'null');
    if (d && d.type === type) draft = d;
  } catch { /* ignore */ }

  const fields = {};
  const errors = {};
  const field = (name, labelText, control, { hint, required, optional, full } = {}) => {
    const err = h('div', { class: 'field-error hidden', id: `${name}-err` });
    errors[name] = err;
    const wrap = h('div', { class: `field${full ? ' full' : ''}`, 'data-field': name },
      h(control.tagName === 'DIV' ? 'span' : 'label', { class: 'label', for: control.id || null },
        labelText, required ? h('span', { class: 'req', 'aria-hidden': 'true' }, ' *') : null, optional ? h('span', { class: 'opt' }, '(optional)') : null),
      hint ? h('span', { class: 'hint' }, hint) : null, control, err);
    return wrap;
  };
  const input = (name, attrs = {}) => (fields[name] = h('input', { class: 'input', id: name, name, ...attrs }));
  const textarea = (name, attrs = {}) => (fields[name] = h('textarea', { class: 'input', id: name, name, ...attrs }));
  const select = (name, options, placeholder, value) => (fields[name] = h('select', { class: 'input', id: name, name },
    h('option', { value: '' }, placeholder), options.map((o) => h('option', { value: o.id, selected: o.id === value }, o.label))));

  const itemName = input('itemName', { maxlength: 80, placeholder: lost ? 'e.g. Black Jansport backpack' : 'e.g. Silver iPhone in a blue case', value: draft?.itemName || '', autocomplete: 'off' });
  const category = select('category', meta.categories, 'Choose a category…', draft?.category);
  const colorGroup = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Colour', id: 'color' },
    [{ id: '', label: 'Not sure', hex: null }, ...meta.colors].map((c) => h('div', { class: 'swatch' },
      h('input', { type: 'radio', name: 'color', id: `color-${c.id || 'none'}`, value: c.id, checked: (draft?.color || '') === c.id }),
      h('label', { for: `color-${c.id || 'none'}` },
        h('span', { class: 'dot', style: c.hex === 'conic' ? 'background:conic-gradient(red,orange,yellow,green,blue,purple,red)' : c.hex ? `background:${c.hex}` : 'background:repeating-linear-gradient(45deg,#ccc 0 4px,#fff 4px 8px)' }),
        c.label))));
  const descCounter = h('span', { class: 'counter' }, '0 / 1500');
  const description = textarea('description', { maxlength: 1500, rows: 5, placeholder: lost
    ? 'Describe the item in your own words: brand, size, what was inside, anything you remember.'
    : 'Describe what you found: type of item, brand, size, condition.' });
  description.value = draft?.description || '';
  const updateCounter = () => { descCounter.textContent = `${description.value.length} / 1500`; };
  description.addEventListener('input', updateCounter);
  updateCounter();
  const features = textarea('features', { maxlength: 600, rows: 3, placeholder: 'e.g. a blue sticker on the front, cracked corner, name written inside, red keychain' });
  features.value = draft?.features || '';
  const area = select('area', meta.areas, 'Choose an area…', draft?.area);
  const locationDetail = input('locationDetail', { maxlength: 160, placeholder: lost ? 'e.g. 2nd floor of the library, near the printers' : 'e.g. on a bench outside the cafeteria entrance' });
  const eventDate = input('eventDate', { type: 'date', max: iso(today), min: minDate, value: draft?.eventDate || iso(today) });
  const eventTime = select('eventTime', TIMES.map((t) => ({ id: t, label: t })), 'Choose a time of day…');
  const contactPhone = input('contactPhone', { type: 'tel', maxlength: 20, placeholder: 'e.g. +212 6 12 34 56 78', autocomplete: 'tel' });
  const handedGroup = !lost ? h('div', { class: 'choice-cards', role: 'radiogroup', id: 'handedIn', 'aria-label': 'Where is the item now?' },
    HANDED.map((o) => h('div', { class: 'choice' },
      h('input', { type: 'radio', name: 'handedIn', id: `handed-${o.id}`, value: o.id }),
      h('label', { for: `handed-${o.id}` }, icon(o.icon), o.label)))) : null;

  // ---- photo
  let photo = null;
  const photoInput = h('input', { type: 'file', id: 'image', accept: 'image/jpeg,image/png,image/webp' });
  const photoArea = h('div');
  const maxMb = 5;
  function showPhoto() {
    clear(photoArea);
    if (photo) {
      const url = URL.createObjectURL(photo);
      photoArea.append(h('div', { class: 'preview' }, h('img', { src: url, alt: 'Selected photo preview' }),
        h('div', null, h('b', null, photo.name), h('div', { class: 'muted small' }, `${(photo.size / 1048576).toFixed(1)} MB`),
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', style: 'margin-top:8px;padding-left:0', onclick: () => { photo = null; photoInput.value = ''; showPhoto(); } }, icon('x'), 'Remove photo'))));
    } else {
      const dz = h('label', { class: 'dropzone', for: 'image' }, icon('camera'),
        h('div', null, h('b', null, 'Add a photo'), h('div', { class: 'muted small' }, `Click to choose, or drag a photo here. JPG, PNG or WebP, up to ${maxMb} MB.`)), photoInput);
      dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
      dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drag'); pick(e.dataTransfer.files[0]); });
      photoArea.append(dz);
    }
  }
  function pick(file) {
    clearError('image');
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return showError('image', 'Please choose a JPG, PNG or WebP image.');
    if (file.size > maxMb * 1048576) return showError('image', `This photo is too large. The maximum is ${maxMb} MB.`);
    photo = file;
    showPhoto();
  }
  photoInput.addEventListener('change', () => pick(photoInput.files[0]));
  showPhoto();

  // ---- errors
  function showError(name, msg) {
    const el = errors[name];
    if (!el) return;
    clear(el).append(icon('alert'), msg);
    el.classList.remove('hidden');
    el.closest('.field')?.classList.add('invalid');
    const ctrl = fields[name] || document.getElementById(name);
    ctrl?.setAttribute('aria-invalid', 'true');
    ctrl?.setAttribute('aria-describedby', `${name}-err`);
  }
  function clearError(name) {
    const el = errors[name];
    if (!el) return;
    el.classList.add('hidden');
    el.closest('.field')?.classList.remove('invalid');
    (fields[name] || document.getElementById(name))?.removeAttribute('aria-invalid');
  }

  const formError = h('div', { 'aria-live': 'assertive' });
  const submitBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, icon('send'), lost ? 'Submit lost report' : 'Submit found report');

  function collect() {
    const v = {
      type,
      itemName: itemName.value.trim(),
      category: category.value,
      color: (form.querySelector('input[name=color]:checked') || {}).value || '',
      description: description.value.trim(),
      features: features.value.trim(),
      area: area.value,
      locationDetail: locationDetail.value.trim(),
      eventDate: eventDate.value,
      eventTime: eventTime.value,
      contactPhone: contactPhone.value.trim(),
      handedIn: lost ? '' : ((form.querySelector('input[name=handedIn]:checked') || {}).value || ''),
    };
    const problems = [];
    if (v.itemName.length < 2) problems.push(['itemName', 'Please give the item a short name.']);
    if (!v.category) problems.push(['category', 'Please choose a category.']);
    if (v.description.length < 10) problems.push(['description', 'Please describe the item in a little more detail (at least 10 characters).']);
    if (!v.area) problems.push(['area', lost ? 'Please choose where you think you lost it. Choose "Somewhere else on campus" if you are not sure.' : 'Please choose where you found it.']);
    if (!lost && v.locationDetail.length < 2) problems.push(['locationDetail', 'Please tell us exactly where you found it.']);
    if (!v.eventDate) problems.push(['eventDate', 'Please choose a date.']);
    else if (v.eventDate > iso(today)) problems.push(['eventDate', 'The date cannot be in the future.']);
    if (!lost && !v.handedIn) problems.push(['handedIn', 'Please tell us where the item is now.']);
    if (v.contactPhone && !/^[+0-9 ()-]{6,20}$/.test(v.contactPhone)) problems.push(['contactPhone', 'Please enter a valid phone number, or leave it empty.']);
    return { v, problems };
  }

  const form = h('form', { class: 'card', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    clear(formError);
    Object.keys(errors).forEach(clearError);
    const { v, problems } = collect();
    if (problems.length) {
      problems.forEach(([n, m]) => showError(n, m));
      formError.append(alertBox('error', 'alert', `Please check ${problems.length === 1 ? 'the highlighted field' : `the ${problems.length} highlighted fields`}.`));
      const first = fields[problems[0][0]] || document.getElementById(problems[0][0]);
      first?.focus?.();
      first?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      return;
    }
    const fd = new FormData();
    Object.entries(v).forEach(([k, val]) => fd.append(k, val));
    fd.append('clientKey', clientKey);
    if (photo) fd.append('image', photo);
    setBusy(submitBtn, true, 'Submitting…');
    try {
      const { report, duplicate } = await api('/reports', { method: 'POST', form: fd });
      sessionStorage.removeItem('gofind.draft');
      sessionStorage.setItem('gofind.lastSubmit', JSON.stringify({ code: report.code, duplicate }));
      ctx.navigate(`#/submitted/${report.code}`);
    } catch (err) {
      setBusy(submitBtn, false);
      if (err.data?.field) showError(err.data.field, err.message);
      formError.append(alertBox('error', 'alert', err.message));
    }
  } },
  draft ? alertBox('info', 'spark', h('b', null, 'Filled in from your chat with the assistant. '), 'Please check every field before you submit.') : null,
  h('div', { class: 'form-grid', style: draft ? 'margin-top:20px' : '' },
    h('div', { class: 'section-label' }, h('span', { class: 'n' }, '1'), 'About the item'),
    field('itemName', lost ? 'What did you lose?' : 'What did you find?', itemName, { required: true, hint: 'A short name, like "Blue water bottle".' }),
    field('category', 'Category', category, { required: true }),
    h('div', { class: 'field full', 'data-field': 'color' }, h('span', { class: 'label' }, 'Main colour', h('span', { class: 'opt' }, '(optional)')), colorGroup),
    field('description', 'Description', h('div', { style: 'display:flex;flex-direction:column;gap:6px' }, description, descCounter), { required: true, full: true, hint: lost ? 'The more detail you give, the easier it is for staff to recognise your item.' : 'Describe what the item looks like. Staff use this to find the owner.' }),
    field('features', 'Distinguishing details', features, { optional: true, full: true, hint: lost ? 'Anything unique: stickers, scratches, a case, a name, what was inside. These help staff confirm the item is yours.' : 'Anything unique you noticed. Tip: staff may keep some details private to check the real owner.' }),
    h('div', { class: 'section-label' }, h('span', { class: 'n' }, '2'), lost ? 'Where and when you lost it' : 'Where and when you found it'),
    field('area', lost ? 'Area on campus' : 'Where did you find it?', area, { required: true, hint: lost ? 'Your best guess is fine.' : null }),
    field('locationDetail', 'Exact spot', locationDetail, { required: !lost, optional: lost, hint: 'Building, floor, room or a nearby landmark.' }),
    field('eventDate', lost ? 'Date you lost it' : 'Date you found it', eventDate, { required: true }),
    field('eventTime', 'Approximate time', eventTime, { optional: true }),
    !lost ? h('div', { class: 'section-label' }, h('span', { class: 'n' }, '3'), 'Where is the item now?') : null,
    !lost ? field('handedIn', 'Where is the item now?', handedGroup, { required: true, full: true, hint: 'If it is valuable (phone, wallet, ID card, keys, laptop), please hand it to the Lost & Found desk.' }) : null,
    h('div', { class: 'section-label' }, h('span', { class: 'n' }, lost ? '3' : '4'), 'Photo and contact'),
    field('image', 'Photo', photoArea, { optional: true, full: true, hint: lost ? 'A photo of the item (or a similar one) helps staff recognise it.' : 'A photo helps the owner and staff recognise the item.' }),
    field('contactPhone', 'Phone number', contactPhone, { optional: true, hint: 'Only staff can see this. We will also contact you through your AUI email.' })),
  formError,
  h('div', { class: 'form-actions' },
    h('a', { class: 'btn btn-ghost btn-lg', href: '#/' }, 'Cancel'),
    submitBtn));

  form.addEventListener('input', (e) => { if (e.target.name) clearError(e.target.name); });
  form.addEventListener('change', (e) => { if (e.target.name) clearError(e.target.name); });

  const side = h('aside', { class: 'sticky' },
    h('div', { class: 'card' },
      h('h3', null, 'What happens after you submit?'),
      h('ul', { class: 'info-list', style: 'margin-top:16px' },
        h('li', null, h('span', { class: 'ic' }, icon('tag')), h('div', null, h('b', null, 'You get a report code'), h('span', null, 'Something like GF-L-1024. Keep it — it identifies your report.'))),
        h('li', null, h('span', { class: 'ic' }, icon('dashboard')), h('div', null, h('b', null, 'Staff see it immediately'), h('span', null, lost ? 'The Lost & Found team reviews it and compares it with items handed in.' : 'The Lost & Found team reviews it and compares it with lost reports.'))),
        h('li', null, h('span', { class: 'ic' }, icon('list')), h('div', null, h('b', null, 'Track it in My Reports'), h('span', null, 'Every status change appears there, with the date and any message from staff. You will also see a notification.'))),
        lost ? h('li', null, h('span', { class: 'ic' }, icon('shield')), h('div', null, h('b', null, 'Collect it safely'), h('span', null, 'When your item is ready, bring your AUI ID card. Staff check details before handing it over.'))) : null)),
    lost
      ? h('div', { class: 'panel-soft' }, h('h3', null, 'Good to know'), h('ul', { style: 'margin:8px 0 0;padding-left:20px;color:var(--text-2)' },
        h('li', null, 'Not sure of the details? ', h('a', { href: '#/assistant' }, 'Ask the assistant'), ' to help you describe it.'),
        h('li', null, 'Lost a bank card? Block it with your bank right away.'),
        h('li', null, 'Only contact campus Security if you think the item was stolen or you feel unsafe.')))
      : h('div', { class: 'panel-soft' }, h('h3', null, 'Thank you for helping!'), h('p', { class: 'muted', style: 'margin:8px 0 0' }, 'Please do not post the item\'s details on social media. Staff check that whoever claims it is the real owner.')));

  return h('div', null,
    h('div', { class: 'page-head' }, h('div', null,
      h('span', { class: 'eyebrow' }, icon(lost ? 'lost' : 'found'), lost ? 'Lost item report' : 'Found item report'),
      h('h1', null, lost ? 'I lost something' : 'I found something'),
      h('p', null, lost
        ? 'Tell us about your item. It takes about two minutes. Fields marked * are required.'
        : 'Thank you for helping a member of the AUI community. Tell us what you found. Fields marked * are required.'))),
    h('div', { class: 'two-col' }, form, side));
}
