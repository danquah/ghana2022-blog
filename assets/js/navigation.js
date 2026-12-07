const button = document.querySelector('.navbar-toggle');
const menu = document.querySelector('#huxblog_navbar');
const panel = menu.querySelector('.navbar-collapse');

function setOpen(open) {
  button.setAttribute('aria-expanded', String(open));
  button.setAttribute('aria-label', open ? 'Luk menu' : 'Åbn menu');
  menu.classList.toggle('in', open);
  panel.style.height = open ? 'auto' : '0px';
}

button.addEventListener('click', () => {
  setOpen(button.getAttribute('aria-expanded') !== 'true');
});

menu.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  setOpen(false);
  button.focus();
});

menu.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => setOpen(false));
});
