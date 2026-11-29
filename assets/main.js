/* =========================================================================
   SNOSHA — PROJECT SCRIPTS
   Home for Snosha-specific JavaScript (Horizon v4.4.0). Loaded once as a module by
   snippets/scripts.liquid (fetchpriority low).

   Rules for anything added here:
   - isolated, idempotent modules (custom elements, or guarded initializers);
   - support Theme Editor re-renders (custom elements re-run connectedCallback on section reload)
     and clean up listeners in disconnectedCallback;
   - only behavior that HTML/CSS or Horizon's own components can't provide.
   Do not move or rewrite Horizon's own modules here.
   ========================================================================= */

/* -------------------------------------------------------------------------
   SnoshaSnapCarousel — shared base for Snosha's native scroll-snap carousels
   (<snosha-care-carousel>, <snosha-reels-carousel>).
   The carousel itself is native CSS scroll-snap (touch, trackpad, wheel, keyboard focus, RTL).
   This base only adds what CSS can't do everywhere:
   1. Centers one card once on load (subclass picks it). Chromium can do this in CSS with
      `scroll-initial-target`; this is the fallback for other browsers. Never re-applied after the
      user scrolls, on resize or on video playback.
   2. Mouse dragging (native scrollers can't be dragged with a mouse; the scrollbar is hidden),
      with the click that ends a drag swallowed so links/buttons don't fire.
   3. Progress fallback: reports scroll progress (0–1) when scroll-driven animations aren't
      supported (Firefox), so the CSS bar still follows the scroll.
   It does nothing when the row isn't scrollable.
   ------------------------------------------------------------------------- */
const DRAG_THRESHOLD = 6;
const supportsScrollTimeline = CSS.supports('animation-timeline', 'scroll()');

class SnoshaSnapCarousel extends HTMLElement {
  /** @type {AbortController | undefined} */
  #controller;
  #userScrolled = false;
  #dragging = false;
  #suppressClick = false;

  /** Selector for the snap cards. @returns {string} */
  get cardSelector() {
    return '';
  }

  /** Card to center once on load; null keeps the native start position. @returns {Element | null} */
  getInitialCard() {
    return null;
  }

  /** Receives the progress fallback (0–1). @param {number} _progress */
  setProgress(_progress) {}

  /** Whether a mouse press may start a drag. @param {PointerEvent} _event */
  canStartDrag(_event) {
    return true;
  }

  get isScrollable() {
    return this.scrollWidth - this.clientWidth > 1;
  }

  connectedCallback() {
    this.#controller = new AbortController();
    const { signal } = this.#controller;

    this.addEventListener('pointerdown', this.#onPointerDown, { signal });
    // Window capture runs before Horizon's declarative `on:click` handlers (document capture,
    // assets/component.js), so the click that ends a drag can't start a video or follow a link.
    window.addEventListener('click', this.#onClick, { capture: true, signal });
    this.addEventListener('dragstart', (event) => event.preventDefault(), { signal });
    this.addEventListener('scroll', this.#onScroll, { passive: true, signal });
    // Any user input before the initial centering runs cancels it.
    for (const type of ['wheel', 'touchstart', 'keydown']) {
      this.addEventListener(type, () => (this.#userScrolled = true), { passive: true, once: true, signal });
    }

    this.onConnect(signal);
  }

  disconnectedCallback() {
    this.#controller?.abort();
  }

  /**
   * Default start-up: wait for layout (fonts, zoom) before centering.
   * @param {AbortSignal} _signal
   */
  onConnect(_signal) {
    requestAnimationFrame(() => requestAnimationFrame(() => this.centerInitialCard()));
  }

  centerInitialCard() {
    if (this.#userScrolled || !this.isScrollable) return this.updateProgress();
    const card = this.getInitialCard();
    if (card) this.scrollCardToCenter(card, 'instant');
    this.updateProgress();
  }

  /**
   * @param {Element} card
   * @param {ScrollBehavior} behavior
   */
  scrollCardToCenter(card, behavior) {
    const cardBox = card.getBoundingClientRect();
    const box = this.getBoundingClientRect();
    const delta = cardBox.left + cardBox.width / 2 - (box.left + box.width / 2);
    if (Math.abs(delta) > 1) this.scrollTo({ left: this.scrollLeft + delta, behavior });
  }

  #onScroll = () => {
    this.updateProgress();
  };

  updateProgress() {
    if (supportsScrollTimeline) return;
    const max = this.scrollWidth - this.clientWidth;
    // scrollLeft runs 0 → negative in RTL, 0 → positive in LTR
    this.setProgress(max > 1 ? Math.min(1, Math.abs(this.scrollLeft) / max) : 0);
  }

  /** @param {PointerEvent} event */
  #onPointerDown = (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !this.isScrollable) return;
    if (!this.canStartDrag(event)) return;
    this.#userScrolled = true;
    this.#suppressClick = false;

    const startX = event.clientX;
    const startScroll = this.scrollLeft;
    const controller = new AbortController();
    const { signal } = controller;

    /** @param {PointerEvent} moveEvent */
    const onMove = (moveEvent) => {
      const delta = moveEvent.clientX - startX;
      if (!this.#dragging) {
        if (Math.abs(delta) < DRAG_THRESHOLD) return;
        this.#dragging = true;
        this.#suppressClick = true;
        this.setAttribute('dragging', '');
        this.setPointerCapture(moveEvent.pointerId);
      }
      this.scrollLeft = startScroll - delta;
    };

    const onUp = () => {
      controller.abort();
      if (!this.#dragging) return;
      this.#dragging = false;
      this.removeAttribute('dragging');
      this.#snapToNearest();
    };

    this.addEventListener('pointermove', onMove, { signal });
    this.addEventListener('pointerup', onUp, { signal });
    this.addEventListener('pointercancel', onUp, { signal });
    this.addEventListener('lostpointercapture', onUp, { signal });
  };

  /** Scrolls to the card closest to the center; mandatory snapping settles the exact position. */
  #snapToNearest() {
    const box = this.getBoundingClientRect();
    const center = box.left + box.width / 2;
    let best = 0;
    let bestDistance = Infinity;
    for (const card of this.querySelectorAll(this.cardSelector)) {
      const cardBox = card.getBoundingClientRect();
      const delta = cardBox.left + cardBox.width / 2 - center;
      if (Math.abs(delta) < bestDistance) {
        bestDistance = Math.abs(delta);
        best = delta;
      }
    }
    this.scrollTo({ left: this.scrollLeft + best, behavior: 'smooth' });
  }

  /** @param {MouseEvent} event */
  #onClick = (event) => {
    if (!this.#suppressClick || !(event.target instanceof Node) || !this.contains(event.target)) return;
    this.#suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  };
}

/* -------------------------------------------------------------------------
   <snosha-care-carousel> — Choose Your Care (sections/snosha-choose-care.liquid)
   Opens on the featured card (< 990px, where the row scrolls); progress → --snosha-care-progress.
   ------------------------------------------------------------------------- */
class SnoshaCareCarousel extends SnoshaSnapCarousel {
  get cardSelector() {
    return '.snosha-care-card';
  }

  getInitialCard() {
    return this.querySelector('.snosha-care-card--featured');
  }

  /** @param {number} progress */
  setProgress(progress) {
    this.closest('.snosha-choose-care')?.style.setProperty('--snosha-care-progress', progress.toFixed(4));
  }
}

if (!customElements.get('snosha-care-carousel')) {
  customElements.define('snosha-care-carousel', SnoshaCareCarousel);
}

/* -------------------------------------------------------------------------
   <snosha-reels-carousel> — Reels (sections/snosha-reels.liquid)
   - Mobile (< 750px) opens on the middle reel: index floor((count - 1) / 2) of the rendered reels
     (1, 2 → 1st; 3, 4 → 2nd; 5, 6 → 3rd; 7 → 4th). Chromium does it in CSS (`scroll-initial-target`
     on .snosha-reel--initial, same index from Liquid). Elsewhere it runs synchronously on upgrade —
     card widths are fixed lengths, so the layout is final — and CSS keeps the row transparent until
     [data-positioned], so the first reel is never painted first. If the row is first laid out at
     >= 750px, the start is applied the first time it becomes the mobile scroller instead. Applied
     once per element: Theme Editor block changes re-render the section (new element); later
     resizing and playback never re-center, and any user input before it cancels it.
   - Toggles [data-overflow] on .snosha-reels (ResizeObserver) so the progress bar only shows when
     the reels overflow. Progress fallback → --snosha-reels-progress.
   - Starting one video pauses the others in this carousel (native controls can resume any of them).
   - A mouse press on a playing video (its controls) never starts a drag.
   - Theme Editor: selecting a Reel block scrolls it into view.
   ------------------------------------------------------------------------- */
const reelsMobileQuery = window.matchMedia('(max-width: 749px)');

class SnoshaReelsCarousel extends SnoshaSnapCarousel {
  get cardSelector() {
    return '.snosha-reel';
  }

  get #root() {
    return this.closest('.snosha-reels');
  }

  getInitialCard() {
    if (!reelsMobileQuery.matches) return null;
    const cards = this.querySelectorAll(this.cardSelector);
    if (cards.length === 0) return null;
    return cards[Math.floor((cards.length - 1) / 2)] ?? null;
  }

  /** @param {number} progress */
  setProgress(progress) {
    this.#root?.style.setProperty('--snosha-reels-progress', progress.toFixed(4));
  }

  /** @param {PointerEvent} event */
  canStartDrag(event) {
    return !(event.target instanceof Element && event.target.closest('video'));
  }

  /** @param {AbortSignal} signal */
  onConnect(signal) {
    this.#updateOverflow();
    this.#applyInitialPosition();
    this.setAttribute('data-positioned', '');

    // Re-evaluates overflow (progress bar visibility). The only movement it can trigger is the
    // pending one-time middle-reel start (see #applyInitialPosition); never a re-center.
    const observer = new ResizeObserver(() => {
      this.#updateOverflow();
      this.#applyInitialPosition();
    });
    observer.observe(this);
    if (this.firstElementChild) observer.observe(this.firstElementChild);
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });

    this.addEventListener('play', this.#onPlay, { capture: true, signal });
    this.addEventListener('shopify:block:select', this.#onBlockSelect, { signal });
  }

  #initialPositionApplied = false;

  /**
   * One-time middle-reel start for the mobile layout. Applied the first time the carousel is laid
   * out as the mobile scroller, not only at load: when the page first renders at >= 750px (Theme
   * Editor desktop → mobile toggle, DevTools device mode, tablet rotation), `scroll-initial-target`
   * has already been consumed by the desktop layout and the row would stay on the first reel.
   * Runs before paint (connect / ResizeObserver), so there is no visible jump. Cancelled by any
   * user input (base class), and never repeated afterwards.
   */
  #applyInitialPosition() {
    if (this.#initialPositionApplied || !reelsMobileQuery.matches || !this.isScrollable) return;
    this.#initialPositionApplied = true;
    this.centerInitialCard();
  }

  #updateOverflow() {
    this.#root?.toggleAttribute('data-overflow', this.isScrollable);
    this.updateProgress();
  }

  /** @param {Event} event */
  #onPlay = (event) => {
    for (const video of this.querySelectorAll('video')) {
      if (video !== event.target && !video.paused) video.pause();
    }
  };

  /** @param {Event} event */
  #onBlockSelect = (event) => {
    const card = event.target instanceof Element ? event.target.closest(this.cardSelector) : null;
    if (card && this.isScrollable) this.scrollCardToCenter(card, 'smooth');
  };
}

if (!customElements.get('snosha-reels-carousel')) {
  customElements.define('snosha-reels-carousel', SnoshaReelsCarousel);
}

/* -------------------------------------------------------------------------
   <snosha-bundle-hotspot> — Bundle showcase (sections/snosha-bundle.liquid)
   One hotspot dot + its product popup (a plain link to the component product; never adds to cart).
   - Mouse: opens on hover; stays open while the pointer moves from the dot into the popup (the
     popup is a child of this element and CSS bridges the gap); closes shortly after leaving both.
   - Touch and keyboard: the dot is a button that toggles the popup (aria-expanded). Tapping or
     clicking outside, Escape, or focus leaving the hotspot closes it. Only one popup is open at a time.
   - Keeps the popup inside the viewport: shifts it sideways and flips it below the dot when there
     is no room above (writes --snosha-popup-shift and [data-below]).
   ------------------------------------------------------------------------- */
const HOTSPOT_CLOSE_DELAY = 120;
const VIEWPORT_MARGIN = 12;

class SnoshaBundleHotspot extends HTMLElement {
  /** @type {AbortController | undefined} */
  #controller;
  /** @type {AbortController | undefined} */
  #openController;
  /** @type {number | undefined} */
  #closeTimer;
  #lastPointerType = '';

  get #button() {
    return /** @type {HTMLButtonElement | null} */ (this.querySelector('.snosha-bundle__dot'));
  }

  get #popup() {
    return /** @type {HTMLElement | null} */ (this.querySelector('.snosha-bundle__popup'));
  }

  get isOpen() {
    return this.hasAttribute('open');
  }

  connectedCallback() {
    this.#controller = new AbortController();
    const { signal } = this.#controller;

    this.addEventListener('pointerdown', (event) => (this.#lastPointerType = event.pointerType), { signal });
    this.addEventListener('pointerenter', this.#onPointerEnter, { signal });
    this.addEventListener('pointerleave', this.#onPointerLeave, { signal });
    this.addEventListener('focusout', this.#onFocusOut, { signal });
    this.#button?.addEventListener('click', this.#onButtonClick, { signal });
  }

  disconnectedCallback() {
    this.#controller?.abort();
    this.#openController?.abort();
    clearTimeout(this.#closeTimer);
  }

  open() {
    clearTimeout(this.#closeTimer);
    if (this.isOpen) return;
    const popup = this.#popup;
    if (!popup) return;

    for (const other of document.querySelectorAll('snosha-bundle-hotspot[open]')) {
      if (other !== this && other instanceof SnoshaBundleHotspot) other.close();
    }

    this.setAttribute('open', '');
    popup.hidden = false;
    this.#button?.setAttribute('aria-expanded', 'true');
    this.#place(popup);

    this.#openController = new AbortController();
    const { signal } = this.#openController;
    document.addEventListener('pointerdown', this.#onDocumentPointerDown, { signal });
    document.addEventListener('keydown', this.#onKeyDown, { signal });
  }

  close() {
    clearTimeout(this.#closeTimer);
    if (!this.isOpen) return;
    this.removeAttribute('open');
    this.removeAttribute('data-below');
    this.style.removeProperty('--snosha-popup-shift');
    const popup = this.#popup;
    if (popup) popup.hidden = true;
    this.#button?.setAttribute('aria-expanded', 'false');
    this.#openController?.abort();
  }

  /** @param {HTMLElement} popup */
  #place(popup) {
    this.removeAttribute('data-below');
    this.style.removeProperty('--snosha-popup-shift');

    let box = popup.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    let shift = 0;
    if (box.left < VIEWPORT_MARGIN) shift = VIEWPORT_MARGIN - box.left;
    else if (box.right > viewportWidth - VIEWPORT_MARGIN) shift = viewportWidth - VIEWPORT_MARGIN - box.right;
    if (shift) this.style.setProperty('--snosha-popup-shift', `${Math.round(shift)}px`);

    if (box.top < VIEWPORT_MARGIN) {
      this.setAttribute('data-below', '');
      box = popup.getBoundingClientRect();
      // No room below either: keep it above (the page can scroll it into view).
      if (box.bottom > window.innerHeight - VIEWPORT_MARGIN) this.removeAttribute('data-below');
    }
  }

  /** @param {PointerEvent} event */
  #onPointerEnter = (event) => {
    if (event.pointerType !== 'mouse') return;
    this.open();
  };

  /** @param {PointerEvent} event */
  #onPointerLeave = (event) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(this.#closeTimer);
    this.#closeTimer = window.setTimeout(() => {
      if (!this.matches(':focus-within')) this.close();
    }, HOTSPOT_CLOSE_DELAY);
  };

  #onButtonClick = () => {
    // A mouse click on a dot that hover already opened keeps it open.
    const pointerType = this.#lastPointerType;
    this.#lastPointerType = '';
    if (pointerType === 'mouse' && this.isOpen) return;
    if (this.isOpen) this.close();
    else this.open();
  };

  /** @param {FocusEvent} event */
  #onFocusOut = (event) => {
    if (event.relatedTarget instanceof Node && this.contains(event.relatedTarget)) return;
    if (this.matches(':hover')) return;
    this.close();
  };

  /** @param {PointerEvent} event */
  #onDocumentPointerDown = (event) => {
    if (event.target instanceof Node && this.contains(event.target)) return;
    this.close();
  };

  /** @param {KeyboardEvent} event */
  #onKeyDown = (event) => {
    if (event.key !== 'Escape') return;
    const hadFocus = this.matches(':focus-within');
    this.close();
    if (hadFocus) this.#button?.focus();
  };
}

if (!customElements.get('snosha-bundle-hotspot')) {
  customElements.define('snosha-bundle-hotspot', SnoshaBundleHotspot);
}

/* -------------------------------------------------------------------------
   Product gallery — keep the selected slide aligned after a thumbnail jump
   (Snosha gallery only: .media-gallery--snosha, product page Buy Box layout).

   Horizon jumps to a non-adjacent slide (thumbnail 1 → 3) by moving the target next to the current
   slide, smooth-scrolling one step, then — when Scroller.finished resolves — putting the slide back
   and scrolling to it instantly (assets/slideshow.js select()). Scroller.finished is a 50ms debounce
   on scroll events, not the real end of the scroll: when the main thread stalls for > 50ms during the
   step (slower phones, busy page), it resolves mid-animation, the DOM is restored, and the browser
   then applies the rest of its smooth animation on top of the instant scroll, so the track rests
   between slides (measured 86–492px off at 4× CPU throttling; exact when idle).

   This guard leaves Horizon's code untouched. After a programmatic selection (thumbnails, zoom,
   variant media) it waits for the browser's own `scrollend` and, if the selected slide isn't aligned
   with the stage, scrolls it into place. Any user scroll, drag, swipe or wheel cancels it, so it never
   fights the user. No timers or polling; one delegated listener set covers every gallery, including
   sections the Theme Editor re-renders. Browsers without `scrollend` keep the native behavior.
   ------------------------------------------------------------------------- */
const GALLERY_SCROLLER = '.media-gallery--snosha slideshow-component > slideshow-container > slideshow-slides';

if (!window.snoshaGalleryAlign && 'onscrollend' in window) {
  window.snoshaGalleryAlign = true;

  /** Selected slide awaiting a settled, aligned scroll, per slideshow. @type {WeakMap<Element, Element>} */
  const pending = new WeakMap();

  /** @param {EventTarget | null} target */
  const galleryScroller = (target) =>
    target instanceof Element ? target.closest(GALLERY_SCROLLER) : null;

  /**
   * Distance (px) between the slide's start edge and the scroller's start edge (padding included).
   * @param {Element} scroller
   * @param {Element} slide
   */
  const startOffset = (scroller, slide) => {
    const style = getComputedStyle(scroller);
    const padding = parseFloat(style.paddingInlineStart) || 0;
    const slideRect = slide.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    return style.direction === 'rtl'
      ? slideRect.right - (scrollerRect.right - padding)
      : slideRect.left - (scrollerRect.left + padding);
  };

  document.addEventListener('slideshow:select', (event) => {
    const slideshow = event.target;
    if (!(slideshow instanceof Element) || !slideshow.querySelector(':scope > slideshow-container > slideshow-slides')) return;
    if (!slideshow.closest('.media-gallery--snosha')) return;

    const { trigger, slide } = /** @type {CustomEvent} */ (event).detail ?? {};
    if (trigger === 'select' && slide instanceof Element) pending.set(slideshow, slide);
    else pending.delete(slideshow); // the user scrolled to a slide: their position wins
  });

  // The user takes over: forget the pending alignment
  for (const type of ['pointerdown', 'wheel', 'touchstart']) {
    document.addEventListener(
      type,
      (event) => {
        const scroller = galleryScroller(event.target);
        const slideshow = scroller?.closest('slideshow-component');
        if (slideshow) pending.delete(slideshow);
      },
      { capture: true, passive: true }
    );
  }

  // scrollend doesn't bubble: listen in the capture phase
  document.addEventListener(
    'scrollend',
    (event) => {
      const scroller = event.target;
      if (!(scroller instanceof Element) || !scroller.matches(GALLERY_SCROLLER)) return;

      const slideshow = scroller.closest('slideshow-component');
      const slide = slideshow && pending.get(slideshow);
      if (!slideshow || !slide) return;

      if (!slide.isConnected || slide.hasAttribute('hidden') || !scroller.contains(slide)) {
        pending.delete(slideshow);
        return;
      }
      if (slideshow.hasAttribute('dragging')) return;

      const offset = startOffset(scroller, slide);
      if (Math.abs(offset) <= 1) return; // aligned (also mid-jump, while Horizon has moved the slide)

      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      scroller.scrollTo({ left: scroller.scrollLeft + offset, behavior: reduceMotion ? 'instant' : 'smooth' });
    },
    { capture: true }
  );
}

/* -------------------------------------------------------------------------
   <snosha-sticky-quantity> — quantity stepper in the Snosha sticky add-to-cart bar
   (sections/product-information.liquid, rendered only with "Use Snosha Buy Box style").

   Horizon's sticky bar has no quantity control: its button "clicks" the main Buy Box button, so the
   quantity added is always the main form's. This stepper therefore never holds its own quantity — it
   calls the main form's native <quantity-selector-component>.updateQuantity(±1) (same min / max /
   step / cart-quantity rules as the Buy Box − / +), which dispatches Horizon's quantity-selector:update
   event that sticky-add-to-cart.js already listens to. The displayed number and disabled states are
   read back from the native selector. Hidden when the main form has no quantity selector.
   ------------------------------------------------------------------------- */
class SnoshaStickyQuantity extends HTMLElement {
  /** @type {AbortController | null} */
  #abort = null;

  connectedCallback() {
    this.#abort?.abort();
    this.#abort = new AbortController();
    const { signal } = this.#abort;

    this.addEventListener('click', this.#onClick, { signal });
    // Cart changes (drawer, other forms) can move the effective max: refresh before interaction
    this.addEventListener('pointerenter', this.#sync, { signal });
    this.addEventListener('focusin', this.#sync, { signal });

    document.addEventListener(
      'quantity-selector:update',
      (event) => {
        if (/** @type {CustomEvent} */ (event).detail?.cartLine) return; // cart drawer lines
        this.#sync();
      },
      { signal }
    );

    // Variant change: the sticky bar and the Buy Box are morphed from the server response
    // (resetting this number); re-read the native selector once that settles.
    this.closest('.shopify-section')?.addEventListener(
      'shopify:product:select',
      (event) => {
        const { promise } = /** @type {CustomEvent & { promise?: Promise<unknown> }} */ (event);
        promise?.then(() => requestAnimationFrame(this.#sync)).catch(() => {});
      },
      { signal }
    );

    this.#sync();
  }

  disconnectedCallback() {
    this.#abort?.abort();
    this.#abort = null;
  }

  /** The main Buy Box form's native quantity selector (same lookup as sticky-add-to-cart.js). */
  #selector() {
    const sticky = /** @type {HTMLElement | null} */ (this.closest('sticky-add-to-cart'));
    const section = this.closest('.shopify-section');
    const productId = sticky?.dataset.productId;
    if (!section || !productId) return null;
    return /** @type {(HTMLElement & { updateQuantity?: (step: number) => void }) | null} */ (
      section.querySelector(
        `product-form-component[data-product-id="${CSS.escape(productId)}"] quantity-selector-component`
      )
    );
  }

  /** @param {MouseEvent} event */
  #onClick = (event) => {
    const button = event.target instanceof Element ? event.target.closest('button[data-step]') : null;
    if (!(button instanceof HTMLButtonElement) || button.disabled) return;
    const selector = this.#selector();
    if (typeof selector?.updateQuantity !== 'function') return;
    selector.updateQuantity(Number(button.dataset.step) || 0);
    this.#sync();
  };

  #sync = () => {
    const selector = this.#selector();
    const input = selector?.querySelector('input[name="quantity"]');
    if (!selector || !(input instanceof HTMLInputElement)) {
      this.hidden = true;
      return;
    }
    this.hidden = false;

    const value = this.querySelector('[data-quantity-value]');
    if (value) value.textContent = input.value;

    const minus = selector.querySelector('button[name="minus"]');
    const plus = selector.querySelector('button[name="plus"]');
    for (const button of this.querySelectorAll('button[data-step]')) {
      if (!(button instanceof HTMLButtonElement)) continue;
      const source = button.dataset.step === '-1' ? minus : plus;
      if (source instanceof HTMLButtonElement) button.disabled = source.disabled;
    }
  };
}

if (!customElements.get('snosha-sticky-quantity')) {
  customElements.define('snosha-sticky-quantity', SnoshaStickyQuantity);
}

/* -------------------------------------------------------------------------
   <snosha-notify-me> — "Notify me when available" under the native buy buttons
   (blocks/buy-buttons.liquid, opt-in "Show Notify me when sold out").

   Visibility: server-rendered from Shopify's variant.available; after a variant change it follows the
   same result Horizon's product-form.js uses to disable Add to cart (the shopify:product:select promise →
   detail.resource.available), so it never keeps its own inventory state. A non-existent option
   combination (resource null) is "unavailable", not sold out → hidden.

   Click: opens the merchant's Omnisend form with Omnisend's documented custom trigger
   (window.omnisend.push(['openForm', id])). The form ID comes from the block setting. Omnisend's
   Back in Stock form reads the product / variant from the page URL, which Horizon keeps on ?variant=.
   window.omnisend is defined by the Omnisend app embed; this element never creates it. If it's
   missing (embed off / blocked), nothing is pushed and the merchant's error text is shown instead.
   ------------------------------------------------------------------------- */
const NOTIFY_REOPEN_DELAY = 1200;

class SnoshaNotifyMe extends HTMLElement {
  /** @type {AbortController | null} */
  #abort = null;
  #generation = 0;
  /** @type {number | undefined} */
  #lockTimer;

  connectedCallback() {
    this.#abort?.abort();
    this.#abort = new AbortController();
    const { signal } = this.#abort;

    this.querySelector('.snosha-notify-me__button')?.addEventListener('click', this.#open, { signal });

    // Same listener target as Horizon's product-form-component.
    this.closest('.shopify-section, dialog, product-card')?.addEventListener('shopify:product:select', this.#onSelect, {
      signal,
    });
  }

  disconnectedCallback() {
    this.#abort?.abort();
    this.#abort = null;
    window.clearTimeout(this.#lockTimer);
  }

  /** @param {Event} event */
  #onSelect = async (event) => {
    const sourceCard = event.target instanceof Element ? event.target.closest('product-card') : null;
    if (sourceCard && !sourceCard.contains(this)) return;

    const generation = ++this.#generation;
    const { promise } = /** @type {Event & { promise?: Promise<any> }} */ (event);
    if (!promise) return;

    let detail;
    try {
      ({ detail } = await promise);
    } catch {
      return; // aborted / superseded selection
    }
    // Same guard as Horizon's product-form.js: only a completed section fetch updates the purchase area.
    if (generation !== this.#generation || !detail?.html) return;

    const { html, newProduct, productId, resource } = detail;
    if (newProduct) {
      this.dataset.productId = String(newProduct.id);
    } else if (productId && String(productId) !== this.dataset.productId) {
      return;
    }

    // Prefer the server-rendered state for the new selection (same Liquid condition as the first render);
    // fall back to the variant data Horizon resolved.
    const rendered = html.querySelector('product-form-component snosha-notify-me');
    const soldOut = rendered ? !rendered.hasAttribute('hidden') : resource != null && resource.available === false;
    this.hidden = !soldOut;
    if (!soldOut) this.#setError(false);
  };

  #open = () => {
    if (this.hidden || this.#lockTimer !== undefined) return; // ignore repeat clicks while it opens

    const formId = this.dataset.formId;
    const queue = /** @type {any} */ (window).omnisend;
    if (!formId || !queue || typeof queue.push !== 'function') {
      this.#setError(true);
      return;
    }

    this.#setError(false);
    // Omnisend never registers its popup forms in the Theme Editor (Shopify.designMode), so openForm is
    // a no-op there by Omnisend's design; it works on the storefront and the theme preview.
    if (/** @type {any} */ (window).Shopify?.designMode) {
      console.info('[snosha-notify-me] Omnisend popups do not open in the Theme Editor. Test in the theme preview.');
    }
    queue.push(['openForm', formId]);

    this.#lockTimer = window.setTimeout(() => {
      this.#lockTimer = undefined;
    }, NOTIFY_REOPEN_DELAY);
  };

  /** @param {boolean} show */
  #setError(show) {
    const error = this.querySelector('.snosha-notify-me__error');
    if (error instanceof HTMLElement) error.hidden = !show || !error.textContent?.trim();
  }
}

if (!customElements.get('snosha-notify-me')) {
  customElements.define('snosha-notify-me', SnoshaNotifyMe);
}

/**
 * <snosha-hero-slideshow> (sections/snosha-hero.liquid, only when the hero has Slide blocks).
 * Horizon's slideshow marks off-screen slides aria-hidden="true" but leaves their links focusable.
 * This mirrors that state onto `inert`, so hidden slides drop out of the tab order and can't be clicked;
 * the visible slide is never inert. Re-runs safely on Theme Editor section reloads.
 */
class SnoshaHeroSlideshow extends HTMLElement {
  /** @type {MutationObserver | undefined} */
  #observer;

  connectedCallback() {
    this.#sync();
    this.#observer = new MutationObserver(this.#sync);
    this.#observer.observe(this, { subtree: true, attributes: true, attributeFilter: ['aria-hidden'] });
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
    this.#observer = undefined;
  }

  #sync = () => {
    for (const slide of this.querySelectorAll('slideshow-slide')) {
      if (!(slide instanceof HTMLElement)) continue;
      const hidden = slide.getAttribute('aria-hidden') === 'true';
      if (slide.inert !== hidden) slide.inert = hidden;
    }
  };
}

if (!customElements.get('snosha-hero-slideshow')) {
  customElements.define('snosha-hero-slideshow', SnoshaHeroSlideshow);
}

/**
 * <snosha-bundle-swatches> (blocks/snosha-bundle-swatches.liquid, bundle product template).
 * Simple Bundles "Infinite Options" renders <select name="properties[...]"> fields inside the product form
 * ([data-simple-bundles-options]) and re-renders them shortly after load; it only reacts to each select's
 * "change" event. This element mirrors every app select as a row of N2-style colour swatches (radio buttons
 * outside the form, so nothing extra is submitted), writes the chosen value back to the app's select and
 * dispatches "change", and hides the app's selects once the swatches are drawn. The app's own option order,
 * default (selected) option and disabled / sold-out options are used as they are.
 * Translations: the app always renders its primary-language values; the block's "App value" / "App group"
 * keys may be translated (Translate & Adapt). On other languages ([data-translated]) the primary-language
 * entries of this block are read once and paired by slot: app value → this language's name and colour.
 */
class SnoshaBundleSwatches extends HTMLElement {
  /** @type {MutationObserver | undefined} */
  #observer;
  /** App value → displayed (translatable) name and swatch colour */
  /** @type {Record<string, {label: string, color: string}>} */
  #colours = {};
  /** App group label → displayed (translatable) group name */
  /** @type {Record<string, string>} */
  #groups = {};
  static #count = 0;

  /**
   * @typedef {{slot: number, value: string, label: string, color?: string}} SwatchEntry
   * @param {ParentNode} root
   * @returns {{colours: SwatchEntry[], groups: SwatchEntry[]}}
   */
  static #entries(root) {
    /** @param {string} selector */
    const read = (selector) => {
      try {
        const data = JSON.parse(root.querySelector(selector)?.textContent || '[]');
        return Array.isArray(data) ? data : [];
      } catch {
        return [];
      }
    };
    return { colours: read('[data-snosha-bundle-colours]'), groups: read('[data-snosha-bundle-groups]') };
  }

  /**
   * Keys from `keys` (by slot) → names / colours from `names` (same slot).
   * @param {{colours: SwatchEntry[], groups: SwatchEntry[]}} keys
   * @param {{colours: SwatchEntry[], groups: SwatchEntry[]}} names
   */
  #index(keys, names) {
    for (const entry of keys.colours) {
      const local = names.colours.find((e) => e.slot === entry.slot) || entry;
      this.#colours[entry.value.trim()] ||= { label: local.label, color: local.color || entry.color || '' };
    }
    for (const entry of keys.groups) {
      const local = names.groups.find((e) => e.slot === entry.slot) || entry;
      this.#groups[entry.value.trim()] ||= local.label;
    }
  }

  connectedCallback() {
    this.#colours = {};
    this.#groups = {};
    this.#resolving = undefined;
    this.#own = SnoshaBundleSwatches.#entries(this);
    // Primary language: the block's own keys are the app's values. Other languages: resolved on first render.
    this.#resolved = !this.hasAttribute('data-translated');
    if (this.#resolved) this.#index(this.#own, this.#own);
    const scope = this.closest('.shopify-section') || document;
    this.#observer = new MutationObserver(() => this.#render(scope));
    this.#observer.observe(scope, { childList: true, subtree: true });
    this.#render(scope);
  }

  /** @type {{colours: SwatchEntry[], groups: SwatchEntry[]}} */
  #own = { colours: [], groups: [] };
  #resolved = true;
  /** @type {Promise<void> | undefined} */
  #resolving;

  /**
   * Other languages, once the app's selects exist: primary-language keys first (what the app renders),
   * then this language's own keys as a fallback. Renders again when done.
   * @param {ParentNode} scope
   */
  #resolve(scope) {
    this.#resolving ||= this.#primaryEntries()
      .then((primary) => {
        if (primary) this.#index(primary, this.#own);
      })
      .finally(() => {
        this.#index(this.#own, this.#own);
        this.#resolved = true;
        delete this.dataset.key;
        if (this.isConnected) this.#render(scope);
      });
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
    this.#observer = undefined;
  }

  /**
   * This block's entries in the primary language: the same product page from the default-language URL
   * (hreflang x-default), this section only (Section Rendering API). Cached per tab.
   * @returns {Promise<{colours: SwatchEntry[], groups: SwatchEntry[]} | null>}
   */
  async #primaryEntries() {
    const sectionId = this.closest('.shopify-section')?.id.replace(/^shopify-section-/, '');
    const href = document.querySelector('link[rel="alternate"][hreflang="x-default"]')?.getAttribute('href');
    if (!sectionId || !href) return null;
    const url = new URL(new URL(href, location.href).pathname, location.origin);
    url.searchParams.set('section_id', sectionId);
    // Not cached in the Theme Editor, where the block's settings change between renders
    const cacheKey = window.Shopify?.designMode
      ? ''
      : `snosha-bundle-swatches:${url.pathname}:${sectionId}:${this.dataset.blockId || ''}`;
    try {
      const cached = cacheKey && sessionStorage.getItem(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch {
      // storage unavailable: fetch below
    }
    try {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) return null;
      const html = new DOMParser().parseFromString(await response.text(), 'text/html');
      const blockId = this.dataset.blockId;
      const match =
        (blockId && html.querySelector(`snosha-bundle-swatches[data-block-id="${CSS.escape(blockId)}"]`)) ||
        html.querySelector('snosha-bundle-swatches');
      if (!match) return null;
      const entries = SnoshaBundleSwatches.#entries(match);
      try {
        if (cacheKey) sessionStorage.setItem(cacheKey, JSON.stringify(entries));
      } catch {
        // storage full or blocked: not cached
      }
      return entries;
    } catch {
      return null;
    }
  }

  /** @param {ParentNode} scope */
  #render(scope) {
    const container = scope.querySelector('form [data-simple-bundles-options]');
    const selects = container ? [...container.querySelectorAll('select[name^="properties["]')] : [];
    const key = selects.map((s) => s.name).join('|');
    // Same app selects as last time: nothing to rebuild (the observer also fires for our own rows)
    if (selects.length && selects.every((s) => s.dataset.snoshaSwatched === 'true') && this.dataset.key === key) return;
    this.dataset.key = key;
    this.querySelectorAll('.snosha-bundle-swatches__group').forEach((group) => group.remove());
    if (!container || !selects.length) {
      container?.removeAttribute('data-snosha-swatches');
      return;
    }
    // Other languages: wait for the primary-language keys (the app's selects stay visible meanwhile)
    if (!this.#resolved) {
      delete this.dataset.key;
      this.#resolve(scope);
      return;
    }

    for (const select of selects) {
      select.dataset.snoshaSwatched = 'true';
      this.append(this.#group(select));
    }
    this.querySelector('[data-snosha-bundle-note]')?.remove();
    container.setAttribute('data-snosha-swatches', '');
  }

  /** @param {HTMLSelectElement} select */
  #group(select) {
    const id = `snosha-bundle-${++SnoshaBundleSwatches.#count}`;
    const labelText =
      (select.id && select.closest('[data-simple-bundles-options]')?.querySelector(`label[for="${CSS.escape(select.id)}"]`)?.textContent) ||
      select.name.replace(/^properties\[|\]$/g, '');

    const fieldset = document.createElement('fieldset');
    fieldset.className = 'variant-option variant-option--buttons variant-option--swatches snosha-bundle-swatches__group';
    const legend = document.createElement('legend');
    legend.textContent = this.#groups[labelText.trim()] || labelText.trim();
    const current = document.createElement('span');
    current.className = 'variant-option__swatch-value';
    legend.append(current);
    fieldset.append(legend);

    const update = () => {
      const option = select.selectedOptions[0];
      current.textContent = option && option.value ? this.#colours[option.value.trim()]?.label || option.value.trim() : '';
      for (const input of fieldset.querySelectorAll('input')) {
        if (input instanceof HTMLInputElement) input.checked = input.value === select.value;
      }
    };

    for (const option of select.options) {
      if (!option.value) continue; // the app's "choose a colour" placeholder
      const colour = this.#colours[option.value.trim()];
      const name = colour?.label || option.value.trim();
      const label = document.createElement('label');
      label.className = 'variant-option__button-label variant-option__button-label--has-swatch';
      if (option.disabled) label.classList.add('snosha-bundle-swatches__item--sold-out');

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = id;
      input.value = option.value;
      input.disabled = option.disabled;
      input.setAttribute('aria-label', option.disabled ? `${name} - ${this.dataset.soldOutLabel || ''}` : name);
      input.addEventListener('change', () => {
        if (!input.checked || select.value === option.value) return;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        update();
      });

      const swatch = document.createElement('span');
      swatch.className = 'swatch swatch--unscaled';
      swatch.style.setProperty('--swatch-background', colour?.color || 'transparent');

      const text = document.createElement('span');
      text.className = 'variant-option__swatch-label';
      text.setAttribute('aria-hidden', 'true');
      text.textContent = name;

      label.append(input, swatch, text);
      fieldset.append(label);
    }

    select.addEventListener('change', update);
    update();
    return fieldset;
  }
}

if (!customElements.get('snosha-bundle-swatches')) {
  customElements.define('snosha-bundle-swatches', SnoshaBundleSwatches);
}
