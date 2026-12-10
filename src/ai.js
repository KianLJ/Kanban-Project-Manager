/* Notes from Claude: writes a study note from a note's attached files and the board, with the Anthropic API.
   The user pastes their own API key. It lives in this device's localStorage only, never in data.json, exports or
   sync. What is sent is listed in the dialog before anything leaves the device. */
/* global el, icon, toast, commit, render, $, docText, plural */

const AI_KEY = 'kanban-claude-key';
const AI_MODEL = 'claude-haiku-5-5';
const AI_KEY_URL = 'https://console.anthropic.com/settings/keys';
const aiKey = () => localStorage.getItem(AI_KEY) || '';
let aiBusy = false;

const AI_SYSTEM = `You write study notes for a university student, inside their Kanban board and notes app.
Write in British English. Output only the note text, in the plain format the app understands:
"# " starts a heading, "- " a bullet, "- [ ] " a to-do, and **double asterisks** mark key terms.
Use no other markdown: no tables, numbered lists, code fences or links.
Be brief: the whole note must stay under 350 words. Short bullets, one line each, no sub-headings.
Use these sections, in this order, leaving out any the material gives nothing for:
# Summary: two or three sentences.
# Key points: at most 8 bullets, only the ideas most worth remembering.
# Definitions: at most 6, as "- **term**: meaning", only terms the student is likely to be tested on.
# Likely exam or assessment topics: at most 4 bullets.
# To-do: at most 6 concrete tasks, such as reading, practice or deadlines named in the material.
When a task matches a card on the board, end the line with (card: exact card title). Put tasks that are not on the board yet first.
Only state what the material supports. If something is unclear or missing, say so instead of guessing.`;

// The board as plain text: lists, open cards with due dates and checklists, and other notes' titles
function boardContext(b, note) {
  const lines = [`Board: ${b.name}`];
  if (b.desc) lines.push(`About: ${b.desc}`);
  for (const col of b.columns) {
    const cards = col.cards.filter((c) => !c.archived);
    lines.push(`List "${col.name}"${col.done ? ' (finished cards)' : ''}: ${cards.length ? '' : 'empty'}`);
    for (const c of cards) {
      const open = c.checklist.filter((i) => !i.done).map((i) => i.text);
      lines.push(`- ${c.title}${c.due ? ` (due ${c.due}${c.dueTime ? ' ' + c.dueTime : ''})` : ''}${c.done ? ' [done]' : ''}${open.length ? `; still to do: ${open.join('; ')}` : ''}`);
    }
  }
  const others = (b.notes || []).filter((n) => n !== note);
  if (others.length) lines.push('Other notes on this board:', ...others.map((n) => `- ${n.title || 'Untitled'}${n.topic ? ` (${n.topic})` : ''}${n.date ? `, ${n.date}` : ''}`));
  return lines.join('\n');
}

// What will be sent, from the ticked parts
function aiParts(b, note, pick) {
  const parts = [];
  for (const f of note.files) if (pick.files.has(f.id)) parts.push({ label: f.name, text: `<file name="${f.name}">\n${docText(f)}\n</file>` });
  if (pick.board) parts.push({ label: 'board cards and lists', text: `<board>\n${boardContext(b, note)}\n</board>` });
  if (pick.body && note.body.trim()) parts.push({ label: 'what is already in this note', text: `<note_so_far title="${note.title}">\n${note.body}\n</note_so_far>` });
  return parts;
}

function drawAiDialog(b, note, pick, error = '') {
  const body = $('ai-body');
  if (!aiKey()) {
    const input = el('input', { id: 'ai-key', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'sk-ant-…' });
    const save = () => {
      const k = input.value.trim();
      if (!k) return;
      localStorage.setItem(AI_KEY, k);
      drawAiDialog(b, note, pick);
    };
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } };
    body.replaceChildren(
      el('p', { textContent: 'Claude reads this note\'s attached files and your board, then writes a summary, key points, definitions, likely exam topics and a to-do list into the note.' }),
      el('ol', { className: 'sync-steps' },
        el('li', {}, 'Create an API key in your Anthropic account: ', el('a', { href: AI_KEY_URL, target: '_blank', rel: 'noopener', textContent: 'open the keys page' }), '.'),
        el('li', { textContent: 'Paste it below and press Save.' })),
      el('label', { className: 'field', htmlFor: 'ai-key' }, el('span', { className: 'field-label', textContent: 'Anthropic API key' }), input),
      el('div', { className: 'dialog-actions' }, el('button', { type: 'button', className: 'btn-primary', textContent: 'Save', onclick: save })),
      el('p', { className: 'muted small', textContent: 'The key is kept on this device only. It is not synced, exported or shared. Anthropic bills your account for each use.' }));
    setTimeout(() => input.focus());
    return;
  }
  const box = (checked, label, detail, onchange) => el('label', { className: 'ai-pick' },
    el('input', { type: 'checkbox', checked, onchange: (e) => { onchange(e.target.checked); drawAiDialog(b, note, pick); } }),
    el('span', {}, label, detail ? el('span', { className: 'muted small', textContent: ' ' + detail }) : ''));
  const parts = aiParts(b, note, pick);
  const chars = parts.reduce((n, p) => n + p.text.length, 0) + AI_SYSTEM.length;
  const tokens = Math.ceil(chars / 4);
  // Haiku 5.5: $0.10 / $0.50 per million tokens ($0.50 / $2.50 for prompts over 100,000 tokens); a note is about 1,000 tokens out
  const cost = tokens > 100000 ? (tokens * 0.5 + 1000 * 2.5) / 1e6 : (tokens * 0.1 + 1000 * 0.5) / 1e6;
  const focus = el('input', { id: 'ai-focus', placeholder: 'e.g. focus on the assessment brief', value: pick.focus, oninput: (e) => { pick.focus = e.target.value.slice(0, 500); } });
  body.replaceChildren(
    el('p', { className: 'field-label', textContent: 'Send to Claude' }),
    ...note.files.map((f) => box(pick.files.has(f.id), f.name, f.kind === 'pptx' ? plural(f.doc.slides.length, 'slide') : 'Word', (on) => (on ? pick.files.add(f.id) : pick.files.delete(f.id)))),
    !note.files.length ? el('p', { className: 'muted small', textContent: 'This note has no attached files. Attach slides or a Word file to get notes on them.' }) : '',
    box(pick.board, 'Board cards and lists', `(${b.columns.reduce((n, c) => n + c.cards.filter((x) => !x.archived).length, 0)} cards, due dates, other notes' titles)`, (on) => { pick.board = on; }),
    note.body.trim() ? box(pick.body, 'What is already in this note', '', (on) => { pick.body = on; }) : '',
    el('label', { className: 'field', htmlFor: 'ai-focus' }, el('span', { className: 'field-label', textContent: 'Anything to focus on (optional)' }), focus),
    el('p', { className: 'muted small', textContent: parts.length
      ? `About ${tokens.toLocaleString()} tokens go to Anthropic, ${cost < 0.01 ? 'under 1 cent' : `roughly $${cost.toFixed(2)}`} on your account. Claude adds its note below what you have written.`
      : 'Tick at least one thing to send.' }),
    error ? el('p', { className: 'sync-error', role: 'alert', textContent: error }) : '',
    el('div', { className: 'dialog-actions' },
      el('button', { type: 'button', className: 'btn-quiet', textContent: 'Forget key', onclick: () => { localStorage.removeItem(AI_KEY); drawAiDialog(b, note, pick); toast('Key removed from this device'); } }),
      el('button', { type: 'button', className: 'btn-primary', disabled: !parts.length || aiBusy, onclick: () => writeAiNote(b, note, pick) }, icon('notes'), 'Write notes')));
}

function openAiDialog(b, note) {
  if (aiBusy) { toast('Claude is still writing the last note.'); return; }
  const pick = { files: new Set(note.files.map((f) => f.id)), board: true, body: false, focus: '' };
  drawAiDialog(b, note, pick);
  $('ai-dialog').showModal();
}

// Server-sent events from the Messages API, as text deltas
async function* aiStream(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const event = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = event.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (data) yield JSON.parse(data);
    }
  }
}

async function writeAiNote(b, note, pick) {
  const parts = aiParts(b, note, pick);
  const sources = parts.map((p) => p.label);
  const ask = `Write study notes from the material below.${pick.focus.trim() ? ` Focus: ${pick.focus.trim()}` : ''}\n\n${parts.map((p) => p.text).join('\n\n')}`;
  aiBusy = true;
  $('ai-dialog').close();
  toast('Claude is writing your notes…');
  const before = note.body;
  const start = before.replace(/\s+$/, '');
  const head = `${start ? start + '\n\n' : ''}# Notes from Claude\nWritten from ${sources.join(', ')} on ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}.\n\n`;
  let text = '';
  let stop = null;
  const show = () => {
    note.body = head + text;
    const area = document.getElementById('note-body');
    if (area && document.querySelector('.note-editor') && area.value !== note.body) {
      const atEnd = area.selectionStart === area.value.length;
      area.value = note.body;
      area.style.height = 'auto';
      area.style.height = Math.max(240, area.scrollHeight) + 'px';
      if (atEnd) area.setSelectionRange(area.value.length, area.value.length);
    }
  };
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': aiKey(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model: AI_MODEL,
        max_tokens: 4000, // short notes; thinking counts toward this too
        stream: true,
        output_config: { effort: 'low' },
        system: AI_SYSTEM,
        messages: [{ role: 'user', content: ask }],
      }),
    });
    if (!res.ok) {
      let msg = '';
      try { msg = (await res.json()).error?.message || ''; } catch { /* no JSON body */ }
      if (res.status === 401) throw new Error('Anthropic did not accept the API key. Open Claude notes again, press Forget key and paste a new one.');
      if (res.status === 429) throw new Error('Anthropic is limiting requests on your account right now. Try again in a minute.');
      if (res.status === 400 && /credit|billing/i.test(msg)) throw new Error('Your Anthropic account has no credit left. Add some in the Anthropic console, then try again.');
      throw new Error(`Anthropic said: ${msg || res.status}`);
    }
    let last = 0;
    for await (const ev of aiStream(res)) {
      if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        text += ev.delta.text;
        show();
        if (Date.now() - last > 2000) { last = Date.now(); commit({ coalesce: true }); }
      } else if (ev.type === 'message_delta' && ev.delta?.stop_reason) stop = ev.delta.stop_reason;
      else if (ev.type === 'error') throw new Error(`Anthropic said: ${ev.error?.message || 'something went wrong'}`);
    }
    if (stop === 'refusal') throw new Error('Claude declined to write notes from this material.');
    if (!text.trim()) throw new Error('Claude sent back no text. Try again.');
    if (stop === 'max_tokens') text += '\n\n(Claude reached its length limit here: the notes may stop early.)';
    show();
    commit();
    toast('Notes written. Check them against your material.');
  } catch (err) {
    note.body = text ? head + text : before; // keep what was written before the error
    commit();
    toast(err instanceof TypeError ? 'Could not reach Anthropic. Check your connection and try again.' : err.message, { error: true });
  } finally {
    aiBusy = false;
    render();
  }
}
