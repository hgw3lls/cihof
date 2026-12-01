// The admin panel. Everything it does goes through window.cihofAdmin, which
// the main process checks again; this page decides only what to show.
(() => {
  const api = window.cihofAdmin;
  const view = document.getElementById('view');
  document.getElementById('close').addEventListener('click', () => api.action('close'));

  // What went wrong, in the app's own words: without the wrapping Electron
  // adds to an error from the main process.
  const say = (error) => String(error?.message ?? error).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '');

  const el = (tag, attrs = {}, ...children) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else if (value !== undefined && value !== null) node.setAttribute(key, value);
    }
    for (const child of children.flat()) node.append(child);
    return node;
  };

  async function render() {
    const state = await api.state();
    view.replaceChildren();
    if (!state.hasPasscode) return state.setupAllowed ? setup() : notSetUp();
    if (state.unlocked) return panel(state);
    if (state.lockedForMs > 0) return locked(state.lockedForMs);
    return keypad({
      prompt: 'Enter the admin passcode',
      onSubmit: async (code, fail) => {
        const result = await api.unlock(code);
        if (result.ok) return render();
        if (result.lockedForMs > 0) return locked(result.lockedForMs);
        fail('That passcode is not right.');
      },
    });
  }

  function notSetUp() {
    view.append(
      el('p', {}, 'Admin settings have not been set up on this display yet.'),
      el('p', { class: 'muted' }, 'With a keyboard attached, press Ctrl+Shift+A to choose an admin passcode.'),
    );
  }

  function locked(ms) {
    const seconds = Math.ceil(ms / 1000);
    view.replaceChildren(el('p', { class: 'prompt' }, `Too many tries. Try again in ${seconds} seconds.`));
    setTimeout(render, Math.min(ms, 5000));
  }

  function setup() {
    let first = null;
    const ask = (prompt) => keypad({
      prompt,
      onSubmit: async (code, fail) => {
        if (first === null) {
          if (!/^\d{4,12}$/.test(code)) return fail('Use 4 to 12 digits.');
          first = code;
          view.replaceChildren();
          return ask('Enter the same passcode again');
        }
        if (code !== first) { first = null; view.replaceChildren(); ask('Choose an admin passcode (4 to 12 digits)'); return; }
        const result = await api.setPasscode(code);
        if (!result.ok) return fail(result.problem);
        render();
      },
    });
    ask('Choose an admin passcode (4 to 12 digits)');
  }

  function keypad({ prompt, onSubmit }) {
    let code = '';
    const dots = el('p', { class: 'dots', 'aria-label': 'Digits entered' });
    const error = el('p', { class: 'error prompt', role: 'alert' });
    const show = () => { dots.textContent = '•'.repeat(code.length); };
    const press = (digit) => { if (code.length < 12) { code += digit; error.textContent = ''; show(); } };
    const fail = (message) => { code = ''; show(); error.textContent = message; };
    const submit = () => { if (code) onSubmit(code, fail); };
    const pad = el('div', { class: 'pad' },
      ...'123456789'.split('').map((digit) => el('button', { type: 'button', onclick: () => press(digit) }, digit)),
      el('button', { type: 'button', onclick: () => { code = code.slice(0, -1); show(); }, 'aria-label': 'Delete' }, '⌫'),
      el('button', { type: 'button', onclick: () => press('0') }, '0'),
      el('button', { type: 'button', onclick: submit }, 'OK'),
    );
    document.onkeydown = (event) => {
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === 'Backspace') { code = code.slice(0, -1); show(); }
      else if (event.key === 'Enter') submit();
    };
    view.append(el('p', { class: 'prompt' }, prompt), dots, error, pad);
  }

  // The panel is organized into pages, one at a time, chosen from the menu
  // down its side. The page chosen stays chosen while the panel is open.
  let page = 'overview';

  function panel(state) {
    document.onkeydown = null;
    const act = (name, confirmText) => async () => {
      if (confirmText && !window.confirm(confirmText)) return;
      await api.action(name);
    };
    const refresh = (next) => panel({ ...state, ...next, unlocked: true });
    const toggle = (key, label, help) => el('div', { class: 'toggle' },
      el('div', {}, el('strong', {}, label), el('p', { class: 'muted' }, help)),
      el('button', {
        type: 'button', 'aria-pressed': String(state.debug[key]),
        onclick: async () => refresh(await api.setDebug({ [key]: !state.debug[key] })),
      }, state.debug[key] ? 'On' : 'Off'),
    );
    const status = displayStatus(state);
    const pages = [
      { id: 'overview', label: 'This display', draw: () => overview(state, status, go) },
      { id: 'attract', label: 'Attract screen', draw: () => attractSection(state) },
      { id: 'films', label: 'Films', badge: status.films, draw: () => filmsSection(state) },
      { id: 'content', label: 'Content', badge: status.content, draw: () => contentSection(state) },
      { id: 'connection', label: 'Staff connection', badge: status.connection, draw: () => connectionSection(state) },
      { id: 'shutdowns', label: 'Shutdown schedule', badge: status.shutdowns, draw: () => shutdownSection(state) },
      {
        id: 'app', label: 'Exhibit and app', draw: () => el('section', {},
          el('h2', {}, 'Exhibit'),
          el('p', { class: 'muted' }, 'For when the exhibit is stuck, or showing the wrong thing.'),
          el('div', { class: 'row' },
            el('button', { type: 'button', onclick: act('home') }, 'Back to the start'),
            el('button', { type: 'button', onclick: act('reload') }, 'Reload'),
            el('button', { type: 'button', onclick: act('recovery') }, 'Recovery panel'),
          ),
          appUpdateSection(state),
          el('h2', {}, 'Application'),
          el('div', { class: 'action' },
            el('div', {}, el('strong', {}, 'Restart app'), el('p', { class: 'muted' }, 'Closes and opens the exhibit again. Visitors see it come back in a few seconds.')),
            el('button', { type: 'button', onclick: act('restart', 'Restart the exhibit app now?') }, 'Restart app'),
          ),
          el('div', { class: 'action' },
            el('div', {}, el('strong', {}, 'Sign out of Windows'), el('p', { class: 'muted' }, 'To reach the administrator account, for example to install a new version of the app. The exhibit comes back when the display account signs in again, or the PC restarts.')),
            el('button', { type: 'button', class: 'danger', onclick: act('signout', 'Close the exhibit and sign out of Windows? The PC goes to its sign-in screen, where an administrator can sign in, for example to install a new version of the app. The exhibit comes back when the display account signs in again, or the PC restarts.') }, 'Sign out of Windows'),
          ),
          el('div', { class: 'action' },
            el('div', {}, el('strong', {}, 'Shut down the PC'), el('p', { class: 'muted' }, 'Closes the exhibit and turns this PC off properly, as a scheduled shutdown does. Also how to check that the PC starts again by itself when the power comes back.')),
            el('button', { type: 'button', class: 'danger', onclick: act('shutdown', 'Close the exhibit and shut this PC down now? It stays off until it is switched on again, or its power is switched off and on at the breakers (if it is set up to start when power returns).') }, 'Shut down'),
          ),
          el('div', { class: 'action' },
            el('div', {}, el('strong', {}, 'Exit to desktop'), el('p', { class: 'muted' }, 'Closes the exhibit and shows the Windows desktop. On an account set up to run only the exhibit there is no desktop, and the screen stays black: sign out instead.')),
            el('button', { type: 'button', class: 'danger', onclick: act('exit', 'Close the exhibit and show the desktop? It stays closed until it is started again or the PC restarts.') }, 'Exit to desktop'),
          ),
        ),
      },
      {
        id: 'settings', label: 'Settings', badge: status.debug, draw: () => el('section', {},
          el('h2', {}, 'Settings'),
          el('div', { class: 'toggle' },
            el('div', {}, el('strong', {}, 'Daily restart'), el('p', { class: 'muted' }, 'Restarts the exhibit app once a day, which keeps a display that runs for months from slowing down. Any time of day, or Off. To turn the PC off, use the Shutdown schedule.')),
            restartPicker(state, refresh),
          ),
          el('div', { class: 'toggle' },
            el('div', {}, el('strong', {}, 'Start at sign-in'), el('p', { class: 'muted' }, 'Opens the exhibit when this computer account signs in.')),
            el('button', {
              type: 'button', 'aria-pressed': String(state.settings.startAtLogin),
              onclick: async () => refresh(await api.setSetting('startAtLogin', !state.settings.startAtLogin)),
            }, state.settings.startAtLogin ? 'On' : 'Off'),
          ),
          el('div', { class: 'toggle' },
            el('div', {}, el('strong', {}, 'Admin passcode'), el('p', { class: 'muted' }, 'The digits that open this panel.')),
            el('button', { type: 'button', onclick: () => changePasscode(state) }, 'Change passcode'),
          ),
          el('h2', {}, 'Debugging'),
          el('p', { class: 'note' }, 'For a developer. These turn themselves off when the app next restarts, including the nightly restart.'),
          toggle('devtools', 'Developer tools', 'Opens Chromium developer tools and allows browser shortcuts (reload, zoom, inspect).'),
          toggle('menus', 'Menus and window', 'Shows the app in a normal window with its menu bar and a right-click menu.'),
          toggle('cursor', 'Mouse pointer', 'Shows the pointer, which is hidden on the touchscreen.'),
        ),
      },
    ];
    if (!pages.some((each) => each.id === page)) page = 'overview';

    // Moving to another page reads the display's state again, so the menu's
    // badges follow what was done on the page before.
    function go(id) {
      page = id;
      api.state().then((next) => (next.unlocked ? panel({ ...next, unlocked: true }) : render())).catch(draw);
    }
    function draw() {
      const current = pages.find((each) => each.id === page);
      view.replaceChildren(el('div', { class: 'layout' },
        el('nav', { class: 'menu', 'aria-label': 'Settings pages' },
          ...pages.map((each) => el('button', {
            type: 'button', ...(each.id === page ? { 'aria-current': 'page' } : {}),
            onclick: () => go(each.id),
          }, el('span', {}, each.label), ...(each.badge ? [el('span', { class: `badge badge--${each.badge.tone}` }, each.badge.text)] : []))),
        ),
        el('div', { class: 'page' }, current.draw()),
      ));
      view.querySelector('.page').scrollTop = 0;
    }
    draw();
  }

  // A new version of the app, from the installer the developer hands over:
  // chosen here, checked by its name, and installed when staff say so.
  function appUpdateSection(state) {
    const section = el('section', { class: 'app-update' });
    const draw = (chosen = null, message = '', problem = '') => {
      section.replaceChildren(
        el('h2', {}, 'New version of the app'),
        el('p', { class: 'muted' }, `This display has version ${state.app.version}. A new version comes as an installer, CIHOF-Exhibit-Setup-<version>.exe, on a USB stick.`),
        ...(chosen
          ? [
            el('div', { class: 'pending' },
              el('p', {}, el('strong', {}, chosen.name)),
              el('p', { class: chosen.kind === 'newer' ? 'muted' : 'note' }, chosen.text),
              el('p', { class: 'muted' }, 'Windows asks for the administrator\'s password. Then the exhibit closes, the new version installs, and the exhibit opens again by itself: about a minute, with the screen dark meanwhile. Its settings, passcode, films folder and content updates are kept.'),
              el('div', { class: 'row' },
                el('button', {
                  type: 'button', class: 'primary',
                  onclick: async () => {
                    try { await api.installAppUpdate(); draw(null, 'Starting the installer. Windows asks for the administrator\'s password next. If you refuse it, nothing changes.'); } catch (error) { draw(chosen, '', say(error)); }
                  },
                }, 'Install it'),
                el('button', { type: 'button', onclick: async () => { await api.cancelAppUpdate(); draw(); } }, 'Cancel'),
              ),
            ),
          ]
          : [el('div', { class: 'row' }, el('button', {
            type: 'button',
            onclick: async () => {
              try {
                const result = await api.chooseAppUpdate();
                draw(result.chosen, '', result.problem ?? '');
              } catch (error) { draw(null, '', say(error)); }
            },
          }, 'Install a new version of the app…'))]),
        el('p', { class: 'prompt', role: 'status' }, message),
        ...(problem ? [el('p', { class: 'error', role: 'alert' }, problem)] : []),
      );
    };
    draw();
    return section;
  }

  /** What needs attention, for the menu and the overview: films missing, an update waiting, a connection open, debugging on. */
  function displayStatus(state) {
    const films = state.films ?? { total: 0, inFolder: 0, inApp: 0, folder: null, folderFound: false };
    const missing = films.total - films.inFolder - films.inApp;
    const content = state.content ?? {};
    const debugOn = Object.values(state.debug ?? {}).some(Boolean);
    return {
      films: films.total === 0 ? null
        : films.folder && !films.folderFound ? { tone: 'warn', text: 'Not found' }
          : missing > 0 ? { tone: 'warn', text: `${missing} missing` }
            : { tone: 'ok', text: 'All found' },
      content: content.unavailable ? { tone: 'warn', text: 'Unavailable' }
        : content.pending ? { tone: 'warn', text: 'Update waiting' }
          : content.onDelivered === false ? { tone: 'ok', text: 'Updated' } : null,
      connection: state.connection?.open ? { tone: 'warn', text: 'Open' } : null,
      debug: debugOn ? { tone: 'warn', text: 'Debug on' } : null,
      shutdowns: state.shutdowns?.rules?.some((rule) => !rule.past) ? { tone: 'ok', text: 'Set' } : null,
    };
  }

  // The first page: what this display is, and anything that needs attention.
  function overview(state, status, go) {
    const films = state.films ?? { total: 0, inFolder: 0, inApp: 0 };
    const content = state.content ?? {};
    const tile = (id, title, line, badge) => el('button', { type: 'button', class: 'tile', onclick: () => go(id) },
      el('span', { class: 'tile__title' }, title, ...(badge ? [el('span', { class: `badge badge--${badge.tone}` }, badge.text)] : [])),
      el('span', { class: 'muted' }, line));
    const restart = state.settings.restartAt === 'off' ? 'No daily restart' : `Restarts daily at ${state.settings.restartAt}`;
    const nextShutdown = state.shutdowns?.next ? `Next: ${state.shutdowns.next}` : 'No shutdowns scheduled';
    return el('section', {},
      el('h2', {}, 'This display'),
      el('div', { class: 'tiles' },
        tile('films', 'Films', films.total ? `${films.inFolder + films.inApp} of ${films.total} can play` : 'This release has no films', status.films),
        tile('content', 'Content', content.unavailable ? 'Updates are not available' : content.pending ? `${content.pending.file} is waiting to be applied` : content.onDelivered === false ? 'Showing an update made in the staff portal' : 'Showing the content delivered with the app', status.content),
        tile('connection', 'Staff connection', state.connection?.open ? 'Open: the staff portal can reach this display' : 'Closed', status.connection),
        tile('shutdowns', 'Shutdown schedule', nextShutdown, status.shutdowns),
        tile('settings', 'Settings', `${restart} · ${state.settings.startAtLogin ? 'starts at sign-in' : 'does not start at sign-in'}`, status.debug),
      ),
      el('h2', {}, 'About'),
      el('dl', {},
        el('dt', {}, 'Release'), el('dd', {}, state.app.release),
        el('dt', {}, 'Content'), el('dd', {}, state.app.content),
        el('dt', {}, 'People'), el('dd', {}, String(state.app.people)),
        el('dt', {}, 'App'), el('dd', {}, `${state.app.version} · ${state.app.platform} · port ${state.settings.port}`),
        el('dt', {}, 'Made by'), el('dd', {}, 'Tony Yanick, for Western Reserve Historical Society'),
      ),
    );
  }

  // Where the films are played from: inside the app, or a folder chosen here.
  function filmsSection(state) {
    const films = state.films ?? { total: 0, inFolder: 0, inApp: 0, missing: [], folder: null, folderFound: false };
    const section = el('section', { 'aria-labelledby': 'filmsTitle' });
    const playback = filmPlayback(state);
    const draw = (current) => {
      const playable = current.inFolder + current.inApp;
      let summary;
      if (current.total === 0) summary = 'This release has no films.';
      else if (current.folder && !current.folderFound) summary = `The films folder cannot be reached: ${current.folder}. Is the drive connected?`;
      else if (current.folder) summary = `${current.inFolder} of ${current.total} films are in the folder${current.inApp ? `, and ${current.inApp} more inside the app` : ''}.`;
      else if (current.inApp === current.total) summary = `All ${current.total} films are inside the app.`;
      else summary = `${current.inApp} of ${current.total} films are inside the app. Choose the folder that holds the films.`;
      const missing = current.total - playable;
      section.replaceChildren(
        el('h2', { id: 'filmsTitle' }, 'Films'),
        el('p', {}, summary),
        ...(current.folder ? [el('p', { class: 'muted' }, current.folder)] : []),
        ...(missing > 0 && current.total > 0 ? [el('p', { class: 'error' }, `${missing} ${missing === 1 ? 'film is' : 'films are'} not found, and show their captions and transcript instead${current.missing.length ? `: ${current.missing.slice(0, 3).join(', ')}${current.missing.length > 3 ? '…' : ''}` : ''}.`)] : []),
        el('div', { class: 'row' },
          el('button', { type: 'button', onclick: async () => draw((await api.chooseVideos()).films) }, current.folder ? 'Choose another folder…' : 'Choose the films folder…'),
          ...(current.folder ? [el('button', { type: 'button', onclick: async () => draw((await api.clearVideos()).films) }, 'Stop using the folder')] : []),
        ),
        playback,
      );
    };
    draw(films);
    return section;
  }

  // How films play: the reviewed captions and transcript offered or not, and
  // how loud. Visitors have no volume control; this is the only one. Each
  // change is saved at once, and the exhibit reopens on its attract screen.
  function filmPlayback(state) {
    const box = el('div', { class: 'playback' });
    const draw = (settings, message = '') => {
      const save = async (name, value) => {
        try { draw((await api.setSetting(name, value)).settings, 'Saved. The exhibit has reopened with it.'); } catch (error) { draw(settings, say(error)); }
      };
      const onOff = (key, label, help) => el('div', { class: 'toggle' },
        el('div', {}, el('strong', {}, label), el('p', { class: 'muted' }, help)),
        el('button', { type: 'button', 'aria-pressed': String(settings[key]), onclick: () => save(key, !settings[key]) }, settings[key] ? 'On' : 'Off'),
      );
      box.replaceChildren(
        el('h2', {}, 'How films play'),
        onOff('captions', 'Captions', 'The reviewed captions, and the Captions button under each film. Off: films play without them, and the button is gone.'),
        onOff('transcripts', 'Transcripts', 'The reviewed transcript, and the Transcript button under each film. Off: the button and the transcript are gone.'),
        ...(!settings.captions || !settings.transcripts
          ? [el('p', { class: 'note' }, 'Captions and transcripts are how a visitor who cannot hear a film follows it. With them off, those visitors get no words from the films.')]
          : []),
        el('div', { class: 'toggle' },
          el('div', {}, el('strong', {}, 'Volume'), el('p', { class: 'muted' }, 'How loud every film plays. Visitors cannot change it.')),
          el('div', { class: 'segments', role: 'radiogroup', 'aria-label': 'Film volume' },
            ...[10, 25, 50, 75, 100].map((percent) => el('button', {
              type: 'button', role: 'radio', 'aria-checked': String(settings.filmVolume === percent),
              onclick: () => save('filmVolume', percent),
            }, `${percent}%`)),
          ),
        ),
        el('p', { class: 'prompt', role: 'status' }, message),
      );
    };
    draw(state.settings);
    return box;
  }

  // The display's content: as delivered, or an update made with the staff
  // portal, any of which can be shown again. Updates are files staff bring
  // on a USB stick or from a shared folder.
  function contentSection(state) {
    const section = el('section', { class: 'content', 'aria-labelledby': 'contentTitle' });
    const when = (iso) => (iso ? new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
    const short = (id) => String(id ?? '').replace(/^content-/, '').slice(0, 8);
    const run = async (work, message = '') => {
      try { draw(await work(), message); } catch (error) { draw(state.content, '', say(error)); }
    };
    const draw = (next, message = '', problem = '') => {
      const current = next.content ?? next;
      state = { ...state, content: current };
      if (current.unavailable) {
        section.replaceChildren(el('h2', { id: 'contentTitle' }, 'Content'), el('p', { class: 'error' }, 'Content updates are not available on this display: its content store could not be opened. The delivered content is shown.'));
        return;
      }
      const showing = current.onDelivered ? current.delivered : current.history.find((entry) => entry.contentVersion === current.active);
      const pending = current.pending;
      const describe = (entry) => [entry.createdBy, when(entry.createdAt)].filter(Boolean).join(' · ');

      const pendingBlock = pending ? el('div', { class: 'pending' },
        el('p', {}, el('strong', {}, pending.file)),
        ...(pending.changes ? [
          el('p', { class: 'muted' }, `Made by ${pending.changes.createdBy ?? 'someone'}${pending.changes.createdAt ? `, ${when(pending.changes.createdAt)}` : ''}.${pending.changes.newFilms ? ` Brings ${pending.changes.newFilms} film(s).` : ''}`),
          ...(pending.changes.summary.length ? [el('ul', {}, ...pending.changes.summary.slice(0, 8).map((line) => el('li', {}, line)))] : []),
        ] : []),
        ...(pending.problems.length
          ? [el('p', { class: 'error' }, `This update cannot be applied: ${pending.problems.join(' ')}`)]
          : [
            ...(pending.stale ? [el('p', { class: 'note' }, pending.stale)] : []),
            el('div', { class: 'row' },
              el('button', {
                type: 'button', class: 'primary',
                onclick: () => {
                  if (pending.stale && !window.confirm('Apply it anyway? What changed on this display since it was made will be replaced. It can be shown again from the list below.')) return;
                  run(() => api.applyUpdate({ force: Boolean(pending.stale), now: true }), 'Applied. The display is showing it now.');
                },
              }, 'Apply and show now'),
              el('button', {
                type: 'button',
                onclick: () => {
                  if (pending.stale && !window.confirm('Apply it anyway? What changed on this display since it was made will be replaced.')) return;
                  run(() => api.applyUpdate({ force: Boolean(pending.stale), now: false }), 'Applied. The display takes it over at its next reset between visitors.');
                },
              }, 'Apply at the next reset'),
            ),
          ]),
        el('div', { class: 'row' }, el('button', { type: 'button', onclick: () => run(() => api.cancelUpdate()) }, 'Cancel')),
      ) : null;

      const versionRow = (entry, delivered) => el('li', { class: 'version' },
        el('div', {},
          el('strong', {}, delivered ? 'The content delivered with the app' : `Update ${short(entry.contentVersion)}`),
          el('p', { class: 'muted' }, delivered ? 'Always kept: going back to it undoes every update.' : `${describe(entry)}${entry.summary[0] ? ` · ${entry.summary[0]}` : ''}`),
        ),
        entry.contentVersion === current.active
          ? el('span', { class: 'muted' }, 'Showing now')
          : el('button', {
            type: 'button',
            onclick: () => {
              if (!window.confirm(delivered ? 'Go back to the content delivered with the app? Every update stays in this list and can be shown again.' : 'Show this version on the display now?')) return;
              run(() => api.restoreContent({ id: delivered ? 'delivered' : entry.contentVersion, now: true }), 'Done. The display is showing it now.');
            },
          }, delivered ? 'Go back to it' : 'Show this version'),
      );

      section.replaceChildren(
        el('h2', { id: 'contentTitle' }, 'Content'),
        el('p', {}, current.onDelivered
          ? 'Showing the content delivered with the app.'
          : `Showing update ${short(current.active)}${showing ? ` (${describe(showing)})` : ''}.`),
        ...(showing && !current.onDelivered && showing.summary.length ? [el('ul', {}, ...showing.summary.slice(0, 5).map((line) => el('li', {}, line)))] : []),
        ...(pendingBlock ? [pendingBlock] : []),
        el('div', { class: 'row' },
          el('button', { type: 'button', onclick: () => run(() => api.chooseUpdate()) }, 'Load a content update…'),
          el('button', {
            type: 'button',
            onclick: async () => {
              try {
                const result = await api.exportContent();
                draw(result, result.exported ? `Exported to ${result.exported.file}. Open it in the staff portal to make the next update.` : '');
              } catch (error) {
                draw(state.content, '', say(error));
              }
            },
          }, 'Export current content…'),
        ),
        el('p', { class: 'muted' }, 'Export gives the staff portal what this display shows now, to make the next update from.'),
        el('h3', {}, 'Versions kept'),
        el('ul', { class: 'versions' },
          ...current.history.map((entry) => versionRow(entry, false)),
          versionRow(current.delivered, true),
        ),
        el('p', { class: 'prompt', role: 'status' }, message),
        ...(problem ? [el('p', { class: 'error', role: 'alert' }, problem)] : []),
      );
    };
    draw(state);
    return section;
  }

  // The staff portal reaching this display over the network, for as long as
  // staff open it. The code is read out to whoever is at the portal.
  function connectionSection(state) {
    const section = el('section', { class: 'connection', 'aria-labelledby': 'connectionTitle' });
    let timer = null;
    const when = (iso) => new Date(iso).toLocaleTimeString([], { timeStyle: 'short' });
    const draw = (connection, problem = '') => {
      clearInterval(timer);
      const choose = el('select', { 'aria-label': 'For how long' }, ...connection.minutes.map((minutes) => el('option', { value: String(minutes), ...(minutes === 30 ? { selected: 'selected' } : {}) }, `${minutes} minutes`)));
      const act = async (work) => {
        try { draw((await work()).connection); } catch (error) { draw(connection, say(error)); }
      };
      const log = connection.log.length
        ? [el('h3', {}, 'What happened'), el('ul', { class: 'log' }, ...connection.log.slice(0, 8).map((entry) => el('li', {}, `${when(entry.at)} · ${entry.what}`)))]
        : [];
      section.replaceChildren(
        el('h2', { id: 'connectionTitle' }, 'Staff connection'),
        ...(connection.open && connection.hotspot
          ? [
            el('p', {}, 'Open, on this display\'s own Wi-Fi. On the staff computer (or phone), join this Wi-Fi:'),
            el('dl', { class: 'wifi' },
              el('dt', {}, 'Wi-Fi'), el('dd', { class: 'code code--small' }, connection.hotspot.name),
              el('dt', {}, 'Password'), el('dd', { class: 'code code--small', 'aria-label': 'Wi-Fi password' }, connection.hotspot.password)),
            el('p', {}, 'Then, in the staff portal, choose The display\'s own Wi-Fi (or type the address ', el('strong', {}, connection.hotspot.address), ') and this code:'),
            el('p', { class: 'code', 'aria-label': 'Pairing code' }, connection.code),
          ]
          : []),
        ...(connection.open && !connection.hotspot
          ? [
            el('p', {}, 'Open. In the staff portal, connect to this display with:'),
            el('p', { class: 'code', 'aria-label': 'Pairing code' }, connection.code),
            el('p', {}, connection.addresses.length
              ? `Address: ${connection.addresses.join(' or ')}`
              : 'This display has no network address: connect it to the museum network first, or close this and open it on the display\'s own Wi-Fi.'),
          ]
          : []),
        ...(connection.open
          ? [
            el('p', { class: 'muted' }, `It closes by itself at ${when(connection.expiresAt)}. The exhibit carries on meanwhile, and the panel can be closed.`),
            el('div', { class: 'row' }, el('button', { type: 'button', onclick: () => act(() => api.closeConnection()) }, 'Close it now')),
          ]
          : [
            el('p', {}, 'Lets the staff portal fetch what this display shows and send it an update over the museum network, instead of on a USB stick. Closed until you open it, and only for as long as you choose.'),
            ...(connection.hotspotSupported
              ? [el('p', { class: 'muted' }, 'Where the display cannot reach the museum network, open it on the display\'s own Wi-Fi: it turns on a Wi-Fi hotspot for the staff computer to join, and turns it off again when the connection closes.')]
              : []),
            el('div', { class: 'row' }, choose,
              el('button', { type: 'button', class: 'primary', onclick: () => act(() => api.openConnection(Number(choose.value))) }, 'Open a staff connection'),
              ...(connection.hotspotSupported
                ? [el('button', { type: 'button', onclick: () => { section.querySelector('.error')?.remove(); section.append(el('p', { class: 'muted', role: 'status' }, 'Turning on the display\'s Wi-Fi… this takes a few seconds.')); act(() => api.openConnection(Number(choose.value), true)); } }, 'Open on the display\'s own Wi-Fi')]
                : [])),
          ]),
        ...log,
        ...(problem ? [el('p', { class: 'error', role: 'alert' }, problem)] : []),
      );
      // While it is open, keep the time and what happened up to date.
      if (connection.open) {
        timer = setInterval(async () => {
          if (!section.isConnected) { clearInterval(timer); return; }
          try { draw((await api.state()).connection); } catch { /* the panel is closing */ }
        }, 5000);
      }
    };
    draw(state.connection);
    return section;
  }

  // What the display shows while nobody is using it. Choices are held here
  // until Save; Preview shows them for thirty seconds without saving.
  function attractSection(state) {
    const saved = {
      attractMode: state.settings.attractMode,
      attractRotate: state.settings.attractRotate,
      spotlightSeconds: state.settings.spotlightSeconds,
      motion: state.settings.motion,
      theme: state.settings.theme,
    };
    const draft = { ...saved };
    const section = el('section', { class: 'attract', 'aria-labelledby': 'attractTitle' });
    const modes = [
      ['mosaic', 'Mosaic', 'The whole hall in greyscale, one portrait in colour at a time.'],
      ['names', 'Name wall', 'Every name, in slow rows. No photographs, so photo quality never shows.'],
      ['stacked', 'Stacked', 'Names above a strip of portraits; the spotlight moves along the strip.'],
    ];

    const draw = (message = '') => {
      const changed = Object.keys(saved).some((key) => draft[key] !== saved[key]);
      const switchRow = (key, label, help) => el('div', { class: 'toggle' },
        el('div', {}, el('strong', {}, label), el('p', { class: 'muted' }, help)),
        el('button', { type: 'button', 'aria-pressed': String(draft[key]), onclick: () => { draft[key] = !draft[key]; draw(); } }, draft[key] ? 'On' : 'Off'),
      );
      section.replaceChildren(
        el('h2', { id: 'attractTitle' }, 'Attract screen and colours'),
        el('p', { class: 'muted' }, `What the display shows while nobody is using it. Now showing: ${modes.find(([id]) => id === saved.attractMode)?.[1] ?? saved.attractMode}.`),
        el('div', { class: 'cards', role: 'radiogroup', 'aria-label': 'Attract screen' },
          ...modes.map(([id, name, help]) => el('button', {
            type: 'button', role: 'radio', class: `card card--${id}`, 'aria-checked': String(draft.attractMode === id),
            onclick: () => { draft.attractMode = id; draw(); },
          }, el('span', { class: 'card__preview', 'aria-hidden': 'true' }), el('strong', {}, name), el('span', { class: 'muted' }, help))),
        ),
        switchRow('attractRotate', 'Rotate through all three', 'A different screen each time the display returns to idle'),
        el('div', { class: 'toggle' },
          el('div', {}, el('strong', {}, 'Spotlight moves every'), el('p', { class: 'muted' }, 'Mosaic and Stacked only')),
          el('div', { class: 'segments', role: 'radiogroup', 'aria-label': 'Spotlight moves every' },
            ...[4, 6, 10].map((seconds) => el('button', {
              type: 'button', role: 'radio', 'aria-checked': String(draft.spotlightSeconds === seconds),
              onclick: () => { draft.spotlightSeconds = seconds; draw(); },
            }, `${seconds} s`)),
          ),
        ),
        switchRow('motion', 'Motion', 'Off stops the drifting rows; the spotlight still moves, without animating'),
        el('div', { class: 'toggle' },
          el('div', {}, el('strong', {}, 'Colours'), el('p', { class: 'muted' }, 'Dark as designed, or light for a bright room. The whole exhibit; films always play on black.')),
          el('div', { class: 'segments', role: 'radiogroup', 'aria-label': 'Colours' },
            ...[['dark', 'Dark'], ['light', 'Light']].map(([theme, label]) => el('button', {
              type: 'button', role: 'radio', 'aria-checked': String(draft.theme === theme),
              onclick: () => { draft.theme = theme; draw(); },
            }, label)),
          ),
        ),
        el('p', { class: 'muted' }, 'Saved on this display only. The display shows its attract screen, in these colours, as soon as you save.'),
        el('div', { class: 'row' },
          el('button', { type: 'button', onclick: () => api.previewAttract({ ...draft }) }, 'Preview for 30 s'),
          el('button', {
            type: 'button', class: 'primary', ...(changed ? {} : { disabled: '' }),
            onclick: async () => {
              try {
                for (const key of Object.keys(draft)) {
                  if (draft[key] !== saved[key]) await api.setSetting(key, draft[key]);
                }
                Object.assign(saved, draft);
                draw('Saved.');
              } catch (error) {
                draw(say(error));
              }
            },
          }, 'Save'),
        ),
        el('p', { class: 'prompt', role: 'status' }, message),
      );
    };
    draw();
    return section;
  }

  // Hours and minutes as two lists, for a touchscreen with no keyboard.
  const pad = (n) => String(n).padStart(2, '0');
  const hourChoices = Array.from({ length: 24 }, (_, h) => pad(h));
  const minuteChoices = Array.from({ length: 12 }, (_, i) => pad(i * 5));
  function timePicker(value, onchange, label) {
    const [hour, minute] = value.split(':');
    const minutes = minuteChoices.includes(minute) ? minuteChoices : [...minuteChoices, minute].sort();
    const option = (choice, current) => el('option', { value: choice, ...(choice === current ? { selected: '' } : {}) }, choice);
    const hours = el('select', { 'aria-label': `${label}: hour`, onchange: () => onchange(`${hours.value}:${mins.value}`) }, ...hourChoices.map((h) => option(h, hour)));
    const mins = el('select', { 'aria-label': `${label}: minutes`, onchange: () => onchange(`${hours.value}:${mins.value}`) }, ...minutes.map((m) => option(m, minute)));
    return el('span', { class: 'time' }, hours, el('span', { 'aria-hidden': 'true' }, ':'), mins);
  }

  function restartPicker(state, refresh) {
    const at = state.settings.restartAt;
    const save = async (value) => refresh(await api.setSetting('restartAt', value));
    if (at === 'off') return el('button', { type: 'button', onclick: () => save('04:00') }, 'Off');
    return el('span', { class: 'row' },
      timePicker(at.padStart(5, '0'), save, 'Daily restart'),
      el('button', { type: 'button', onclick: () => save('off') }, 'Turn off'));
  }

  // When the PC shuts itself down, so it is off before the power is switched
  // off at the breakers. Each shutdown is a time and the days it applies to.
  function shutdownSection(state) {
    const section = el('section', { class: 'shutdowns' });
    let rules = (state.shutdowns?.rules ?? []).map(({ text, past, ...rule }) => rule);
    const now = new Date();
    const years = [now.getFullYear(), now.getFullYear() + 1, now.getFullYear() + 2];
    const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const fresh = () => ({ time: '18:00', repeat: 'daily', weekly: [1, 2, 3, 4, 5], monthly: [], dates: [], month: pad(now.getMonth() + 1), day: pad(now.getDate()), year: 'every' });
    let draft = fresh();
    let adding = false;

    const save = async (next, message) => {
      try {
        const result = await api.setSetting('shutdowns', next);
        state = { ...state, ...result };
        rules = next;
        draft = fresh();
        adding = false;
        draw(message);
      } catch (error) { draw('', say(error)); }
    };
    const chips = (items, chosen, pick, label) => el('div', { class: 'chips', role: 'group', 'aria-label': label },
      ...items.map(([value, text]) => el('button', { type: 'button', 'aria-pressed': String(chosen.includes(value)), onclick: () => pick(value) }, text)));
    const flip = (list, value) => (list.includes(value) ? list.filter((each) => each !== value) : [...list, value]);
    const describeDate = (date) => {
      const parts = date.split('-');
      const [year, month, day] = parts.length === 3 ? parts : [null, ...parts];
      return `${Number(day)} ${months[Number(month) - 1]}${year ? ` ${year}` : ', every year'}`;
    };

    function editor() {
      const repeatChoice = el('div', { class: 'segments', role: 'radiogroup', 'aria-label': 'Repeats' },
        ...[['daily', 'Every day'], ['weekly', 'Days of the week'], ['monthly', 'Days of the month'], ['dates', 'Dates in the year']].map(([value, text]) => el('button', {
          type: 'button', role: 'radio', 'aria-checked': String(draft.repeat === value), onclick: () => { draft.repeat = value; draw(); },
        }, text)));
      const days = {
        daily: () => [],
        weekly: () => [chips(weekdays.map((name, i) => [i, name]), draft.weekly, (i) => { draft.weekly = flip(draft.weekly, i); draw(); }, 'Days of the week')],
        monthly: () => [chips([...Array.from({ length: 31 }, (_, i) => [i + 1, String(i + 1)]), ['last', 'Last day']], draft.monthly, (d) => { draft.monthly = flip(draft.monthly, d); draw(); }, 'Days of the month'),
          el('p', { class: 'muted' }, 'A day a month does not have (the 31st in April) is skipped that month; choose Last day for the end of every month.')],
        dates: () => {
          const daysIn = new Date(2024, Number(draft.month), 0).getDate();
          if (Number(draft.day) > daysIn) draft.day = pad(daysIn);
          const option = (value, text, current) => el('option', { value, ...(value === current ? { selected: '' } : {}) }, text);
          return [
            el('div', { class: 'row' },
              el('select', { 'aria-label': 'Day', onchange: (e) => { draft.day = e.target.value; } }, ...Array.from({ length: daysIn }, (_, i) => option(pad(i + 1), String(i + 1), draft.day))),
              el('select', { 'aria-label': 'Month', onchange: (e) => { draft.month = e.target.value; draw(); } }, ...months.map((name, i) => option(pad(i + 1), name, draft.month))),
              el('select', { 'aria-label': 'Year', onchange: (e) => { draft.year = e.target.value; } }, option('every', 'Every year', draft.year), ...years.map((y) => option(String(y), String(y), draft.year))),
              el('button', { type: 'button', onclick: () => {
                const date = draft.year === 'every' ? `${draft.month}-${draft.day}` : `${draft.year}-${draft.month}-${draft.day}`;
                if (!draft.dates.includes(date)) draft.dates = [...draft.dates, date];
                draw();
              } }, 'Add this date'),
            ),
            draft.dates.length
              ? el('ul', { class: 'dates' }, ...draft.dates.map((date) => el('li', {}, describeDate(date), el('button', { type: 'button', onclick: () => { draft.dates = draft.dates.filter((d) => d !== date); draw(); } }, 'Remove'))))
              : el('p', { class: 'muted' }, 'No dates yet. Choose a day and month (and a year, for one time only), then Add this date.'),
          ];
        },
      }[draft.repeat]();
      const rule = () => ({ time: draft.time, repeat: draft.repeat, ...(draft.repeat === 'weekly' ? { days: draft.weekly } : {}), ...(draft.repeat === 'monthly' ? { days: draft.monthly } : {}), ...(draft.repeat === 'dates' ? { dates: draft.dates } : {}) });
      return el('div', { class: 'pending' },
        el('div', { class: 'toggle' }, el('strong', {}, 'Shut down at'), timePicker(draft.time, (value) => { draft.time = value; }, 'Shutdown time')),
        el('p', {}, el('strong', {}, 'On')), repeatChoice,
        ...days,
        el('div', { class: 'row' },
          el('button', { type: 'button', class: 'primary', onclick: () => save([...rules, rule()], 'Saved.') }, 'Save this shutdown'),
          el('button', { type: 'button', onclick: () => { draft = fresh(); adding = false; draw(); } }, 'Cancel'),
        ),
      );
    }

    const draw = (message = '', problem = '') => {
      const described = state.shutdowns?.rules ?? [];
      section.replaceChildren(
        el('h2', {}, 'Shutdown schedule'),
        el('p', { class: 'muted' }, 'Turns this PC off properly at these times, so it is already off when the power is switched off at the breakers. Set as many as you need: every day, chosen days of the week, chosen days of the month, or dates in the year (holidays, closures).'),
        ...(state.shutdowns && !state.shutdowns.supported ? [el('p', { class: 'note' }, 'This display is not running Windows, so it will not shut itself down.')] : []),
        el('p', { class: 'note' }, state.shutdowns?.next ? `Next shutdown: ${state.shutdowns.next}.` : 'No shutdown is scheduled. The PC stays on until its power is switched off.'),
        described.length
          ? el('ul', { class: 'versions' }, ...described.map((rule, index) => el('li', { class: 'version' },
            el('div', {}, el('strong', {}, rule.text), ...(rule.past ? [el('p', { class: 'muted' }, 'All its dates have passed.')] : [])),
            el('button', { type: 'button', onclick: () => { if (window.confirm(`Remove this shutdown?\n${rule.text}`)) save(rules.filter((_, i) => i !== index), 'Removed.'); } }, 'Remove'))))
          : el('p', { class: 'muted' }, 'No shutdowns yet.'),
        adding ? editor() : el('div', { class: 'row' }, el('button', { type: 'button', class: 'primary', onclick: () => { adding = true; draw(); } }, 'Add a shutdown')),
        el('p', { class: 'muted' }, 'Within two minutes of the app starting, a shutdown is not done, so a PC whose power comes back at a shutdown time stays on. A shutdown missed while the PC was off is not done late.'),
        el('h2', {}, 'When the power comes back'),
        el('p', { class: 'muted' }, 'Windows cannot switch a PC on. It starts by itself when power returns only if its BIOS/UEFI setting for that (often "Restore on AC power loss" or "After power failure") is set to Power On, not Last State: after a proper shutdown the last state is off. The staff guide explains how to set it, and to test it with Shut down the PC.'),
        el('p', { class: 'prompt', role: 'status' }, message),
        ...(problem ? [el('p', { class: 'error', role: 'alert' }, problem)] : []),
      );
    };
    draw();
    return section;
  }

  function changePasscode(state) {
    let first = null;
    view.replaceChildren();
    const ask = (prompt) => keypad({
      prompt,
      onSubmit: async (code, fail) => {
        if (first === null) {
          if (!/^\d{4,12}$/.test(code)) return fail('Use 4 to 12 digits.');
          first = code; view.replaceChildren(); return ask('Enter the new passcode again');
        }
        if (code !== first) { first = null; view.replaceChildren(); return ask('They did not match. Choose a new passcode'); }
        const result = await api.setPasscode(code);
        if (!result.ok) return fail(result.problem);
        panel({ ...state, unlocked: true });
      },
    });
    ask('Choose a new passcode (4 to 12 digits)');
  }

  render().catch((error) => { view.textContent = say(error); });
})();
