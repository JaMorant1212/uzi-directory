(() => {
  const section = document.querySelector('#lyric-lab');
  const find = selector => section.querySelector(selector);
  const input = find('input');
  const ranks = find('.lyric-ranks');
  const results = find('.lyric-results');
  const status = find('.lyric-status');
  const seafood = 'pescatarian pescetarian pescatarianism pescetarianism seafood fish fishes salmon trout tuna swordfish lobster lobsters shrimp sushi oyster oysters crab crabs scallops tilapia cod halibut seaweed caviar calamari catfish crawfish'.split(' ');
  let vocabulary, rankings, songs;
  let topic = false;
  let revision = 0;
  const format = n => n.toLocaleString();
  const label = (n, noun) => format(n) + ' ' + noun + (n === 1 ? '' : 's');
  const tokenize = s => s.normalize('NFKC').toLowerCase().replaceAll('’', "'").match(/[a-z0-9]+(?:'[a-z0-9]+)*/g) || [];

  async function wordId(word) {
    word = word.replace(/^pescetarian(?=s?$|ism$)/, 'pescatarian');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(word));
    const key = Array.from(new Uint8Array(digest,0,8), byte => byte.toString(16).padStart(2,'0')).join('');
    return vocabulary.get(key);
  }

  function choose(query, isTopic = false) {
    input.value = query;
    topic = isTopic;
    search();
  }

  async function search() {
    const generation = ++revision;
    if (!songs) return;
    results.replaceChildren();
    const words = topic ? seafood : tokenize(input.value);
    if (!words.length) {
      status.textContent = 'Enter a word or a phrase to find recordings.';
      return;
    }
    const ids = await Promise.all(words.map(wordId));
    if (generation !== revision) return;
    const keywords = new Map(ids.map((id,i) => [id,words[i].replace(/^pescetarian/, "pescatarian")]));
    const matches = [];
    for (const song of songs) {
      let mentions = 0;
      const terms = new Set();
      for (let i=0; i<song.tokens.length; i++) {
        const token = song.tokens[i];
        if (topic) {
          if (!keywords.has(token)) continue;
          terms.add(keywords.get(token));
        } else if (token !== ids[0] || i+ids.length > song.tokens.length ||
                   !ids.every((id,j) => id === song.tokens[i+j])) continue;
        mentions++;
      }
      if (mentions) matches.push({song, mentions, terms});
    }
    matches.sort((a,b) => b.mentions-a.mentions || a.song.title.localeCompare(b.song.title));
    const total = matches.reduce((sum,m) => sum+m.mentions,0);
    status.textContent = label(total,'indexed mention')+' across '+label(matches.length,'recording')+
      (topic ? ' · Seafood keywords include figurative uses.' : /pesc[ae]tarian/i.test(input.value) ? ' · Includes both spellings.' : ' · Within indexed lyrics.');
    if (!matches.length) status.textContent = 'No matches in the indexed lyrics. Some recordings have partial coverage or no transcription yet.';
    for (const {song,mentions,terms} of matches) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = '#song/'+encodeURIComponent(song.id);
      link.textContent = song.title;
      const info = document.createElement('small');
      info.textContent = [...terms, song.coverage, label(mentions,'mention')].filter(Boolean).join(' · ');
      li.append(link, info);
      if (song.source) {
        const citation = document.createElement("a");
        citation.href = song.source;
        citation.textContent = song.source.includes("/theelderemo/") ? "Genius transcription" : song.source.includes("/huggingartists/") ? "Genius via HuggingArtists" : song.source.includes("lrclib.net/") ? "LRCLIB" : "Lyric source";
        li.append(citation);
      }
      results.append(li);
    }
  }

  function showRanks() {
    ranks.replaceChildren();
    for (const [phrase, mentions, recordings] of rankings[Number(find('select').value)]) {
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
      songs = data.songs.map(([id,title,source,encoded]) => {
        const bytes = atob(encoded);
        const tokens = new Uint16Array(bytes.length/2);
        for (let i=0;i<tokens.length;i++) tokens[i] = bytes.charCodeAt(2*i) + 256*bytes.charCodeAt(2*i+1);
        return {id,title,tokens,coverage: data.coverage?.[id]?.coverage,source: typeof source === "number" ? "https://lrclib.net/api/get/"+source : source};
      });
      find('.lyric-coverage').textContent = label(songs.length,'indexed recording')+' · Includes full transcriptions and partial snippets';
      find('fieldset').disabled = false;
      find('select').disabled = false;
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
  input.oninput = () => { topic=false; search(); };
  find('.lyric-shortcuts').onclick = event => {
    const button = event.target.closest('button');
    if (button) choose(button.textContent, button.hasAttribute('data-topic'));
  };
  find('select').onchange = showRanks;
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
