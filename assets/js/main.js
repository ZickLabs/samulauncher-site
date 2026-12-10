/* SamuLauncher — interações do site */
(() => {
  'use strict';

  const header = document.querySelector('.site-header');
  const menuToggle = document.querySelector('.menu-toggle');
  const mobileMenu = document.getElementById('menu-mobile');
  const toast = document.querySelector('.toast');
  const toastText = document.querySelector('[data-toast-text]');

  /* ---------- Header no scroll ---------- */
  let lastStuck = false;
  const onScroll = () => {
    const stuck = window.scrollY > 8;
    if (stuck !== lastStuck) {
      header.classList.toggle('is-stuck', stuck);
      lastStuck = stuck;
    }
  };

  if (header) {
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  /* ---------- Menu mobile ---------- */
  const closeMenu = () => {
    header.classList.remove('is-open');
    if (menuToggle) {
      menuToggle.setAttribute('aria-expanded', 'false');
      menuToggle.setAttribute('aria-label', 'Abrir menu');
    }
    document.body.style.overflow = '';
  };

  const openMenu = () => {
    header.classList.add('is-open');
    menuToggle.setAttribute('aria-expanded', 'true');
    menuToggle.setAttribute('aria-label', 'Fechar menu');
    document.body.style.overflow = 'hidden';
  };

  if (menuToggle && mobileMenu) {
    menuToggle.addEventListener('click', () => {
      header.classList.contains('is-open') ? closeMenu() : openMenu();
    });

    mobileMenu.addEventListener('click', (event) => {
      if (event.target.closest('a')) closeMenu();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && header.classList.contains('is-open')) {
        closeMenu();
        menuToggle.focus();
      }
    });

    window.addEventListener('resize', () => {
      if (window.innerWidth > 900 && header.classList.contains('is-open')) closeMenu();
    });
  }

  /* ---------- Toast ---------- */
  let toastTimer;
  const showToast = (message) => {
    if (!toast) return;
    if (message && toastText) toastText.textContent = message;
    toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 2800);
  };

  /* ---------- Copiar hash ---------- */
  const copyText = async (text) => {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (error) {
        /* segue para o fallback */
      }
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    if (!ok) throw new Error('copy failed');
  };

  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.addEventListener('click', async () => {
      const target = document.querySelector(button.getAttribute('data-copy'));
      if (!target) return;

      const label = button.querySelector('span');
      const original = label ? label.textContent : '';

      try {
        await copyText(target.textContent.trim());
        button.classList.add('is-copied');
        if (label) label.textContent = 'Copiado';
        showToast('Hash SHA-256 copiado para a área de transferência.');
        setTimeout(() => {
          button.classList.remove('is-copied');
          if (label) label.textContent = original;
        }, 2200);
      } catch (error) {
        showToast('Não foi possível copiar. Selecione o hash manualmente.');
      }
    });
  });

  /* ---------- Download feedback ---------- */
  document.querySelectorAll('[data-download]').forEach((link) => {
    link.addEventListener('click', () => {
      showToast('Download iniciado. Confira a pasta de downloads do seu navegador.');
    });
  });

  /* ---------- Reveal on scroll ---------- */
  const revealItems = document.querySelectorAll('[data-reveal]');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (!('IntersectionObserver' in window) || reduceMotion) {
    revealItems.forEach((item) => item.classList.add('is-visible'));
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
    );
    revealItems.forEach((item) => observer.observe(item));
  }

  /* ---------- Scrollspy ---------- */
  const spyLinks = new Map();
  document.querySelectorAll('.nav__link[href^="#"]').forEach((link) => {
    const section = document.querySelector(link.getAttribute('href'));
    if (section) spyLinks.set(section, link);
  });

  if (spyLinks.size) {
    let ticking = false;
    const updateSpy = () => {
      ticking = false;
      const line = window.scrollY + 140;
      let active = null;
      spyLinks.forEach((link, section) => {
        if (section.offsetTop <= line) active = link;
      });
      document.querySelectorAll('.nav__link.is-active').forEach((link) => {
        link.classList.remove('is-active');
        link.removeAttribute('aria-current');
      });
      if (active) {
        active.classList.add('is-active');
        active.setAttribute('aria-current', 'true');
      }
    };

    window.addEventListener(
      'scroll',
      () => {
        if (!ticking) {
          ticking = true;
          window.requestAnimationFrame(updateSpy);
        }
      },
      { passive: true }
    );
    updateSpy();
  }

  /* ---------- Ano do rodapé ---------- */
  const year = document.querySelector('[data-year]');
  if (year) year.textContent = String(new Date().getFullYear());
})();
