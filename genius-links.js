const geniusLink = (() => {
  let pages;
  const loaded = fetch('/genius-links.json').then(response => {
    if (response.ok) return response.json();
  }).then(data => { pages = data || {}; }).catch(() => {});
  return track => {
    const link = document.createElement('a');
    const title = track.title.split('|')[0].trim();
    const artist = track.artists && track.artists !== 'N/A' ? track.artists : 'Lil Uzi Vert';
    link.href = 'https://genius.com/search?q='+encodeURIComponent(artist+' '+title);
    link.textContent = 'Find lyrics on Genius ↗';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'record-link';
    link.addEventListener('click', event => event.stopPropagation());
    function setDirectLink() {
      const id = Number(track.geniusPage) || pages?.[track.id];
      if (Number.isSafeInteger(id) && id > 0) {
        link.href = 'https://genius.com/songs/'+id;
        link.textContent = 'View lyrics on Genius ↗';
      }
    }
    if (pages || track.geniusPage) setDirectLink();
    else loaded.then(setDirectLink);
    return link;
  };
})();
