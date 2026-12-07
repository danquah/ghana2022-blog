import PhotoSwipeLightbox from '../vendor/photoswipe-5.4.4/photoswipe-lightbox.esm.min.js';
import { core } from '@params';

const lightbox = new PhotoSwipeLightbox({
  gallery: '[data-photo-gallery]',
  children: 'a[data-pswp-width]',
  pswpModule: () => import(core),
  loop: false,
  preload: [1, 1],
  showHideAnimationType: 'fade',
  returnFocus: false,
  closeTitle: 'Luk',
  zoomTitle: 'Zoom',
  arrowPrevTitle: 'Forrige billede',
  arrowNextTitle: 'Næste billede',
  indexIndicatorSep: ' af ',
  errorMsg: 'Billedet kunne ikke indlæses.',
});

lightbox.on('firstUpdate', () => {
  const viewer = lightbox.pswp;
  const opener = viewer.getItemData(viewer.currIndex).element;
  viewer.element.setAttribute('aria-label', 'Billeder i indlægget');
  viewer.element.setAttribute('aria-modal', 'true');
  viewer.on('destroy', () => opener.focus({ preventScroll: true }));
});

lightbox.on('uiRegister', () => {
  lightbox.pswp.ui.registerElement({
    name: 'photo-caption',
    appendTo: 'root',
    onInit(caption, viewer) {
      viewer.on('change', () => {
        const { element, alt } = viewer.currSlide.data;
        const figure = element.closest('figure');
        caption.textContent = figure?.querySelector('figcaption')?.textContent.trim() || alt?.trim() || '';
      });
    },
  });
});

lightbox.init();
