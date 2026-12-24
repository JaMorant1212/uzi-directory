(() => {
  const section = document.querySelector('#lyric-lab');
  const find = selector => section.querySelector(selector);
  const input = find('input');
  const ranks = find('.lyric-ranks');
  const results = find('.lyric-results');
  const status = find('.lyric-status');
  const seafood = 'pescatarian pescetarian pescatarianism pescetarianism seafood fish fishes salmon trout tuna swordfish lobster lobsters shrimp sushi oyster oysters crab crabs scallops tilapia cod halibut seaweed caviar calamari catfish crawfish'.split(' ');
  let vocabulary, rankings, songs;
  let searchWords = [];
  let topic = false;
  let revision = 0;
  const format = n => n.toLocaleString();
  const label = (n, noun) => format(n) + ' ' + noun + (n === 1 ? '' : 's');
  const tokenize = s => s.normalize('NFKC').toLowerCase().replaceAll('’', "'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g) || [];

  let localWordIds = new Map();
  async function wordId(word) {
    word = word.replace(/^pescetarian(?=s?$|ism$)/, 'pescatarian');
    if (localWordIds.has(word)) return localWordIds.get(word);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(word));
    const key = Array.from(new Uint8Array(digest,0,8), byte => byte.toString(16).padStart(2,'0')).join('');
    return vocabulary.get(key);
  }

  // Shared results use the index's own word dictionary. Keep line boundaries
  // for display while allowing phrase matches across adjacent lines.
  const displayWords = new Map();

  function addIndexedContext(li, song, start, length) {
    if (start < 0) return;
    const excerpt = document.createElement('p');
    excerpt.className = 'lyric-excerpt';
    if (song.correction) {
      const bold = document.createElement('strong');
      bold.textContent = song.correction;
      excerpt.append(bold, ' · Reported match. Surrounding lyrics pending.');
      li.append(excerpt);
      return;
    }
    const last = start + length;
    let left = start, right = last;
    const radius = Math.max(0, Math.floor((10 - length) / 2));
    while (left > 0 && start - left < radius && displayWords.has(song.tokens[left-1])) left--;
    while (right < song.tokens.length && right - last < radius && displayWords.has(song.tokens[right])) right++;
    const bold = document.createElement('strong');
    if (left > 0) excerpt.append('… ');
    for (let i = left; i < right; i++) {
      const word = displayWords.get(song.tokens[i]);
      if (!word) return;
      const separator = song.breaks.has(i) ? '\n' : ' ';
      if (i === start) {
        if (i > left) excerpt.append(separator);
        excerpt.append(bold);
      }
      const matched = i >= start && i < last;
      const parent = matched ? bold : excerpt;
      if (i !== start && i !== left) parent.append(separator);
      parent.append(word);
    }
    if (right < song.tokens.length) excerpt.append(' …');
    li.append(excerpt);
  }

  // Keep user-selected transcriptions in this tab only.
  const localLyrics = new Map();
  const normalizeWord = word => word.toLowerCase().normalize('NFKC')
    .replace(/[’']/g, '').replace(/^pescetarian/, 'pescatarian');

  function addContext(li, song, words, partial) {
    const key = song.id || song.geniusPage || song.source;
    const original = localLyrics.get(key);
    if (original) {
      const tokens = [...original.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)];
      const normalized = tokens.map(token => normalizeWord(token[0]));
      const query = words.map(normalizeWord);
      const hits = [];
      for (let i = 0; i < tokens.length; i++) {
        const length = topic ? 1 : query.length;
        const matches = topic ? query.includes(normalized[i]) : query.every((word, j) =>
          partial && j === length - 1 ? normalized[i+j]?.startsWith(word) : normalized[i+j] === word);
        if (matches) hits.push([i, i+length-1]);
      }
      if (hits.length) {
        const [first,last] = hits[0];
        const start = tokens[Math.max(0,first-8)].index;
        const tail = tokens[Math.min(tokens.length-1,last+8)];
        const end = tail.index + tail[0].length;
        const excerpt = document.createElement('p');
        excerpt.style.cssText = 'flex-basis:100%;margin:.25rem 0;white-space:pre-wrap';
        let cursor = start;
        for (const [a,b] of hits) {
          const from = tokens[a].index, to = tokens[b].index + tokens[b][0].length;
          if (from < cursor || to > end) continue;
          const bold = document.createElement('strong');
          bold.textContent = original.slice(from,to);
          excerpt.append(original.slice(cursor,from),bold);
          cursor = to;
        }
        excerpt.append(original.slice(cursor,end));
        li.append(excerpt);
      }
      if (!hits.length) {
        const note = document.createElement('small');
        note.textContent = 'No matching passage in the selected file.';
        li.append(note);
      }
      return;
    }
  }

  function enableLocalLyrics() {
    const panel = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Search a lyrics file from your device';
    const track = document.createElement('select');
    track.setAttribute('aria-label','Recording for the lyrics file');
    const catalog = new Map(songs.filter(song => song.id && !song.correction).map(song => [song.id,song]));
    for (const song of [...catalog.values()].sort((a,b) => a.title.localeCompare(b.title))) {
      track.add(new Option(song.title,song.id));
    }
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.txt,text/plain';
    file.setAttribute('aria-label','Choose a plain-text lyrics file');
    const notice = document.createElement('p');
    notice.setAttribute('role','status');
    notice.textContent = 'Choose a recording and its plain-text lyrics. The file stays in this tab.';
    let nextLocalId = -1;
    const localIds = new Map();
    file.onchange = async () => {
      if (!file.files.length) return;
      const song = catalog.get(track.value);
      const selected = file.files[0];
      file.disabled = track.disabled = true;
      try {
        const original = await selected.text();
        const words = tokenize(original);
        if (!words.length) throw Error('empty lyrics');
        for (const word of new Set(words)) {
          if (localIds.has(word)) continue;
          const known = await wordId(word);
          const canonical = word.replace(/^pescetarian(?=s?$|ism$)/,'pescatarian');
          const id = known ?? localIds.get(canonical) ?? nextLocalId--;
          localIds.set(canonical,id);
          localIds.set(word,id);
          searchWords.push([word,id]);
          searchWords.push([canonical,id]);
        }
        searchWords.sort((a,b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
        const tokens = words.map(word => localIds.get(word));
        const counts = new Map();
        for (const token of tokens) counts.set(token,(counts.get(token)||0)+1);
        songs = songs.filter(entry => !(entry.local && entry.id === song.id));
        songs.unshift({...song,source:null,coverage:'your lyrics file',tokens,counts,local:true});
        localLyrics.set(song.id,original);
        localWordIds = localIds;
        notice.textContent = 'Searchable in this tab: '+song.title;
        await search();
      } catch { notice.textContent = 'Choose a readable plain-text file containing lyrics.'; }
      finally { file.value = ''; file.disabled = track.disabled = false; }
    };
    panel.append(summary,notice,track,file);
    find('fieldset').after(panel);
  }

  function choose(query, isTopic = false) {
    input.value = query;
    topic = isTopic;
    search();
  }

  function addPrefixMatches(group, prefix) {
    let lo = 0, hi = searchWords.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (searchWords[mid][0] < prefix) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < searchWords.length && searchWords[i][0].startsWith(prefix); i++) {
      group.add(searchWords[i][1]);
    }
  }

  function matchPriority({song, mentions}) {
    if (!mentions) return 0;
    if (song.local) return 4;
    if (song.direct) return 3;
    return song.correction ? 1 : 2;
  }

  async function search(editing = false) {
    const generation = ++revision;
    if (!songs) return;
    const words = topic ? seafood : tokenize(input.value);
    if (!words.length) {
      results.replaceChildren();
      status.textContent = 'Enter a word or a phrase to find recordings.';
      return;
    }
    const groups = await Promise.all(words.map(async word => {
      const variants = new Set([word, word.replaceAll("'", "")]);
      const contraction = word.match(/^(im|ive|ill|id|youre|youve|theyre|theyve|weve|couldnt|wouldnt|shouldnt|dont|doesnt|didnt|cant|wont|aint|isnt|wasnt|arent|werent|thats|whats|its)$/);
      if (contraction) variants.add(word.replace(/(nt|re|ve|ll|m|d|s)$/, ending =>
        ending === 'nt' ? "n't" : "'" + ending));
      return new Set((await Promise.all([...variants].map(wordId))).filter(id => id !== undefined));
    }));
    if (generation !== revision) return;
    const partial = editing && !topic && /[a-z0-9’']$/i.test(input.value);
    if (partial) addPrefixMatches(groups[groups.length-1], words[words.length-1]);
    const grouped = new Map();
    for (const group of groups) {
      const key = [...group].sort().join(',');
      if (!grouped.has(key)) grouped.set(key, {group, count: 0});
      grouped.get(key).count++;
    }
    const requirements = [...grouped.values()];
    const matches = [];
    const topicNames = new Map();
    if (topic) groups.forEach((group, i) => {
      for (const id of group) topicNames.set(id, words[i].replace(/^pescetarian/, 'pescatarian'));
    });
    for (const song of songs) {
      let mentions = 0;
      let firstMatch = -1;
      const terms = new Set();
      if (topic) {
        for (let i = 0; i < song.tokens.length; i++) {
          const token = song.tokens[i];
          if (!topicNames.has(token)) continue;
          if (firstMatch < 0) firstMatch = i;
          terms.add(topicNames.get(token));
          mentions++;
        }
      } else if (requirements.every(({group}) => [...group].some(id => song.counts.has(id)))) {
        for (let i = 0; i <= song.tokens.length - groups.length; i++) {
          if (groups.every((group, j) => group.has(song.tokens[i+j]))) {
            if (firstMatch < 0) firstMatch = i;
            mentions++;
          }
        }
        if (!mentions && groups.length > 1) {
          // Each repeated query word must be present as many times as requested.
          if (requirements.every(({group, count}) =>
            [...group].reduce((n,id) => n + (song.counts.get(id) || 0), 0) >= count)) {
            matches.push({song, mentions, terms});
          }
        }
      }
      if (mentions) matches.push({song, mentions, terms, firstMatch});
    }
    // A word absent from the prefix dictionary can still occur in older transcriptions.
    // Keep candidates for completed words while the visitor finishes typing.
    let showingCompleted = false;
    if (!matches.length && partial && groups.length > 1) {
      const completed = groups.slice(0,-1);
      for (const song of songs) {
        if (completed.every(group => [...group].some(id => song.counts.has(id)))) {
          matches.push({song, mentions: 0, terms: new Set()});
        }
      }
      showingCompleted = matches.length > 0;
    }
    const best = new Map();
    for (const match of matches) {
      const key = match.song.id ?? match.song.geniusPage ?? match.song.source;
      const previous = best.get(key);
      if (!previous || matchPriority(match) > matchPriority(previous) ||
          (matchPriority(match) === matchPriority(previous) && match.mentions > previous.mentions)) {
        best.set(key, match);
      }
    }
    matches.length = 0;
    matches.push(...best.values());
    matches.sort((a,b) => Number(!!b.mentions)-Number(!!a.mentions) || Number(!a.song.id)-Number(!b.song.id) || b.mentions-a.mentions || a.song.title.localeCompare(b.song.title));
    const named = matches.filter(m => m.song.id);
    const exact = named.filter(m => m.mentions);
    const outsideCatalog = matches.filter(m => !m.song.id && m.song.geniusPage).length;
    const unconfirmed = matches.length - named.length - outsideCatalog;
    const related = named.length - exact.length;
    status.textContent = [
      label(exact.length, 'catalog recording') + (topic ? ' with seafood terms' : ' with an exact match'),
      related && label(related,'other catalog recording')+' containing all words',
      outsideCatalog && label(outsideCatalog,'additional Genius song'),
      unconfirmed && format(unconfirmed)+(unconfirmed === 1 ? ' source entry' : ' source entries') + ' with unconfirmed title',
      topic && 'Seafood keywords include figurative uses.'
    ].filter(Boolean).join(' · ');
    if (partial && matches.length) status.textContent = showingCompleted
      ? 'Showing matches for the completed words while you type.'
      : 'Matching words starting with “'+words[words.length-1]+'” · '+label(matches.length,'result');
    if (!matches.length) status.textContent = 'No matches in the indexed lyrics. Some recordings have partial coverage or no transcription yet.';
    const rendered = document.createDocumentFragment();
    for (const {song,mentions,terms,firstMatch = -1} of matches) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = song.id ? '/#song/'+encodeURIComponent(song.id) : song.geniusPage ? 'https://genius.com/songs/'+song.geniusPage : song.source;
      link.textContent = song.title;
      const info = document.createElement('small');
      info.textContent = mentions ? [...terms, label(mentions,'mention')].join(' · ') : 'All words in this recording';
      if (showingCompleted) info.textContent = 'Matches completed words';
      if (song.correction) info.textContent = 'Owner correction';
      if (song.coverage) info.textContent += ' · '+song.coverage;
      li.append(link, info);
      if (song.id || song.geniusPage) {
        const directPage = song.geniusPage || song.source?.match?.(/^https:\/\/genius\.com\/songs\/(\d+)$/)?.[1];
        const genius = geniusLink({...song, geniusPage: directPage});
        const phrase = topic ? [...terms][0] : input.value.trim();
        if (phrase) genius.addEventListener('click', () => {
          if (genius.pathname.startsWith('/songs/')) {
            genius.hash = ':~:text='+encodeURIComponent(phrase).replaceAll('-', '%2D');
          }
        });
        li.append(genius);
      }
      if (song.id && song.source && !song.source.startsWith("https://genius.com/songs/")) {
        const citation = document.createElement("a");
        citation.href = song.source;
        citation.textContent = song.source.startsWith("https://genius.com/songs/") ? "Genius lyrics" : song.source.includes("/theelderemo/") ? "Genius transcription" : song.source.includes("/huggingartists/") ? "Genius via HuggingArtists" : song.source.includes("lrclib.net/") ? "LRCLIB" : "Lyric source";
        li.append(citation);
      }
      if (song.local) addContext(li, song, words, partial);
      else addIndexedContext(li, song, firstMatch, topic ? 1 : words.length);
      rendered.append(li);
    }
    results.replaceChildren(rendered);
  }

  function showRanks() {
    ranks.replaceChildren();
    for (const [phrase, mentions, recordings] of rankings[Number(find('.lyric-rank-head select').value)]) {
      const li = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = phrase;
      button.addEventListener('click', () => choose(phrase));
      const totals = document.createElement('small');
      totals.textContent = format(mentions)+'× · '+label(recordings,'song');
      li.append(button, totals);
      ranks.append(li);
    }
  }

  async function load() {
    try {
      const response = await fetch('lyric-index.json');
      if (!response.ok) throw Error('index unavailable');
      const data = await response.json();
      vocabulary = new Map(data.vocabulary.map((hash,i) => [hash,i+1]));
      rankings = data.rankings;
      searchWords = data.searchWords || [];
      for (const [word,id] of searchWords) {
        if (!displayWords.has(id)) displayWords.set(id,word);
      }
      const catalog = new Map(data.songs.map(row => [row[0],row[1]]));
      const external = new Map((data.geniusSongs || []).map(([page,title,artist,encoded]) =>
        [page,[null,title+' · '+artist,'https://genius.com/songs/'+page,encoded,page]]));
      const archive = (data.sourceRows || []).map(([row,id,encoded]) => {
        const page = data.geniusRowPages?.[row];
        return [id,catalog.get(id) || external.get(page)?.[1] || 'Genius source entry #'+(row+1)+' · title unconfirmed',
          'https://huggingface.co/datasets/huggingartists/lil-uzi-vert/viewer/default/train?row='+row,encoded,page];
      });
      const variants = (data.geniusVariants || []).map(([id,page,encoded]) => [
        id,catalog.get(id),'https://genius.com/songs/'+page,encoded,page
      ]);
      for (const [key,page,source,encoded] of data.previousLyrics || []) {
        const id = typeof key === 'string' ? key : null;
        const title = id ? catalog.get(id) : external.get(page)?.[1];
        if (title) variants.push([id,title,source ?? 'https://genius.com/songs/'+page,encoded,page]);
      }
      songs = [...data.songs,...archive,...variants,...external.values()].map(([id,title,source,encoded,geniusPage],position) => {
        const bytes = atob(encoded);
        const tokens = new Uint16Array(bytes.length/2);
        for (let i=0;i<tokens.length;i++) tokens[i] = bytes.charCodeAt(2*i) + 256*bytes.charCodeAt(2*i+1);
        const breaks = new Set();
        let positionInSong = 0;
        for (const token of tokens) {
          if (token === 0) breaks.add(positionInSong);
          else positionInSong++;
        }
        const words = tokens.filter(token => token !== 0);
        const counts = new Map();
        for (const id of words) counts.set(id, (counts.get(id) || 0) + 1);
        const page = geniusPage || String(source).match(/^https:\/\/genius\.com\/songs\/(\d+)$/)?.[1];
        const primary = position < data.songs.length || position >= data.songs.length + archive.length + variants.length;
        const direct = primary && !!data.geniusRefresh?.[page];
        return {id,title,geniusPage,direct,tokens: words,counts,breaks,coverage: position < data.songs.length ? data.coverage?.[id]?.coverage : null,source: typeof source === "number" ? "https://lrclib.net/api/get/"+source : source};
      });
      // An isolated correction must never create a phrase next to a snippet.
      for (const {id,word,page} of data.corrections || []) {
        const token = await wordId(word);
        if (!catalog.has(id) || token === undefined) continue;
        if (songs.some(song => song.id === id && song.counts.has(token))) continue;
        songs.push({id,title:catalog.get(id),geniusPage:page,correction:word,
          coverage:'partial',tokens:[token],counts:new Map([[token,1]])});
      }
      find('.lyric-coverage').textContent = label(catalog.size,'catalog recording')+' · '+label(external.size,'additional Genius song')+' · '+archive.filter(row => !row[0] && !row[4]).length+' additional searchable transcriptions with unconfirmed titles';
      find('fieldset').disabled = false;
      find('.lyric-rank-head select').disabled = false;
      enableLocalLyrics();
      showRanks();
      await search();
    } catch {
      status.textContent = 'The lyric index could not load. ';
      const retry = document.createElement('button');
      retry.textContent = 'Try again';
      retry.onclick = load;
      status.append(retry);
    }
  }
  input.oninput = () => { topic=false; search(true); };
  input.onkeydown = event => {
    if (event.key === 'Enter') search();
  };
  find('.lyric-shortcuts').onclick = event => {
    const button = event.target.closest('button');
    if (button) choose(button.textContent, button.hasAttribute('data-topic'));
  };
  find('.lyric-rank-head select').onchange = showRanks;
  const initialQuery = new URLSearchParams(location.search).get('lyric');
  topic = !initialQuery;
  input.value = initialQuery || 'Fish & seafood';
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
    }, {rootMargin:'500px'});
    observer.observe(section);
  } else load();
})();


