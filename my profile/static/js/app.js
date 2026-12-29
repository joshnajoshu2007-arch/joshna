(function () {
  'use strict';

  const DEFAULT_AVATAR = '/static/img/profile-default.png';
  let currentEmail = 'joshujoshna4@gmail.com';
  let currentGithub = 'https://github.com/joshnajoshu2007-arch';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(url, allowRelative = true) {
    if (!url) return '';
    const trimmed = String(url).trim();
    if (allowRelative && (trimmed.startsWith('/uploads/') || trimmed.startsWith('/static/'))) {
      return trimmed;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.href;
      }
    } catch (_) {
      return '';
    }
    return '';
  }

  function gmailComposeUrl(email) {
    const params = new URLSearchParams({
      view: 'cm',
      fs: '1',
      to: email || 'joshujoshna4@gmail.com',
    });
    return 'https://mail.google.com/mail/?' + params.toString();
  }

  function setText(id, value) {
    const el = document.getElementById(id);
    if (el && value != null) el.textContent = value;
  }

  function setHref(id, url) {
    const el = document.getElementById(id);
    const clean = safeUrl(url, true);
    if (el && clean) el.setAttribute('href', clean);
  }

  function showToast(message) {
    const toast = document.getElementById('public-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      toast.hidden = true;
    }, 2600);
  }

  /* Theme toggle */
  function initTheme() {
    const btn = document.getElementById('theme-toggle');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem('kj_theme', next);
      } catch (_) {}
    });
  }

  /* Navbar scroll state + mobile drawer + active link tracking */
  function initNavigation() {
    const navbar = document.getElementById('navbar');
    const menuBtn = document.getElementById('mobile-menu-toggle');
    const drawer = document.getElementById('mobile-drawer');

    window.addEventListener('scroll', () => {
      if (navbar) navbar.classList.toggle('scrolled', window.scrollY > 12);
    }, { passive: true });

    if (menuBtn && drawer) {
      menuBtn.addEventListener('click', () => {
        const isOpen = !drawer.hidden;
        drawer.hidden = isOpen;
        menuBtn.setAttribute('aria-expanded', String(!isOpen));
      });
      drawer.querySelectorAll('a').forEach((link) => {
        link.addEventListener('click', () => {
          drawer.hidden = true;
          menuBtn.setAttribute('aria-expanded', 'false');
        });
      });
    }

    const sectionIds = ['about', 'education', 'skills', 'projects', 'certifications', 'contact'];
    const navLinks = Array.from(document.querySelectorAll('.nav-links a'));
    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const id = entry.target.getAttribute('id');
            navLinks.forEach((a) => {
              a.classList.toggle('active', a.getAttribute('href') === '#' + id);
            });
          }
        });
      }, { rootMargin: '-35% 0px -55% 0px' });

      sectionIds.forEach((id) => {
        const el = document.getElementById(id);
        if (el) observer.observe(el);
      });
    }
  }

  /* Scroll Reveal */
  function observeReveals() {
    const nodes = document.querySelectorAll('.reveal:not(.is-visible)');
    if (!('IntersectionObserver' in window)) {
      nodes.forEach((n) => n.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08 });
    nodes.forEach((n) => io.observe(n));
  }

  /* Render Profile */
  function renderProfile(profile) {
    if (!profile) return;
    currentEmail = profile.email || currentEmail;
    currentGithub = profile.github_url || currentGithub;
    const composeUrl = profile.gmail_compose_url || gmailComposeUrl(currentEmail);
    const photoUrl = safeUrl(profile.photo_url, true) || DEFAULT_AVATAR;

    document.title = `${profile.full_name} — ${profile.professional_title || 'Portfolio'}`;

    const fullTitle = profile.professional_title || 'B.Tech Student | Aspiring Software Tester';
    const roleLabel = fullTitle.includes('|')
      ? fullTitle.split('|').slice(1).join('|').trim() || 'Aspiring Software Tester'
      : fullTitle;

    setText('nav-name', profile.full_name);
    setText('hero-name', profile.full_name);
    setText('hero-title', fullTitle);
    setText('hero-location', profile.location);
    setText('hero-interest', `${roleLabel} · AI & Data Science`);
    setText('hero-caption-value', roleLabel);
    setText('about-name', profile.full_name);
    setText('about-role', fullTitle);
    setText('about-introduction', profile.introduction);
    setText('fact-interest', profile.career_interest || 'Software Testing');
    setText('contact-location-text', profile.location);
    setText('footer-name', profile.full_name);
    setText('footer-copy-name', profile.full_name);
    setText('footer-title', fullTitle);
    setText('footer-year', String(new Date().getFullYear()));

    // Profile photo reflected everywhere on the site
    ['nav-avatar', 'hero-photo', 'about-photo'].forEach((id) => {
      const img = document.getElementById(id);
      if (img) {
        img.src = photoUrl;
        img.alt = `Portrait of ${profile.full_name}`;
        img.onerror = () => {
          img.onerror = null;
          img.src = DEFAULT_AVATAR;
        };
      }
    });

    const favicon = document.getElementById('dynamic-favicon');
    if (favicon) {
      favicon.href = photoUrl;
      const lower = photoUrl.toLowerCase();
      if (lower.endsWith('.svg')) favicon.type = 'image/svg+xml';
      else if (lower.endsWith('.webp')) favicon.type = 'image/webp';
      else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) favicon.type = 'image/jpeg';
      else favicon.type = 'image/png';
    }

    // Gmail Compose links
    ['nav-contact-btn', 'mobile-contact-btn', 'hero-contact-btn', 'contact-gmail-btn', 'footer-email'].forEach((id) => {
      setHref(id, composeUrl);
    });

    const emailLink = document.getElementById('contact-email-text');
    if (emailLink) {
      emailLink.textContent = currentEmail;
      emailLink.setAttribute('href', 'mailto:' + currentEmail);
    }

    // Mobile number — strictly hidden unless owner explicitly enabled public display
    const mobileRow = document.getElementById('contact-mobile-row');
    const mobileLink = document.getElementById('contact-mobile-text');
    if (mobileRow && mobileLink) {
      if (profile.show_mobile && profile.mobile) {
        mobileLink.textContent = profile.mobile;
        mobileLink.setAttribute('href', 'tel:' + profile.mobile.replace(/[^\d+]/g, ''));
        mobileRow.hidden = false;
      } else {
        mobileLink.textContent = '';
        mobileRow.hidden = true;
      }
    }

    // GitHub & LinkedIn links
    ['hero-github-btn', 'contact-github-link', 'footer-github'].forEach((id) => {
      const el = document.getElementById(id);
      const valid = safeUrl(profile.github_url, false);
      if (el) {
        if (valid) {
          el.setAttribute('href', valid);
          el.hidden = false;
        } else {
          el.hidden = true;
        }
      }
    });

    ['hero-linkedin-btn', 'contact-linkedin-link', 'footer-linkedin'].forEach((id) => {
      const el = document.getElementById(id);
      const valid = safeUrl(profile.linkedin_url, false);
      if (el) {
        if (valid) {
          el.setAttribute('href', valid);
          el.hidden = false;
        } else {
          el.hidden = true;
        }
      }
    });

    // Resume button — only shown when a real PDF is uploaded
    const resumeBtn = document.getElementById('hero-resume-btn');
    if (resumeBtn) {
      const resumeUrl = safeUrl(profile.resume_url, true);
      if (resumeUrl) {
        resumeBtn.setAttribute('href', resumeUrl);
        resumeBtn.hidden = false;
      } else {
        resumeBtn.hidden = true;
      }
    }
  }

  /* Render Education Timeline */
  function renderEducation(items) {
    const list = document.getElementById('education-timeline');
    if (!list) return;
    if (!Array.isArray(items) || items.length === 0) {
      list.innerHTML = `<li class="empty-state"><h3>Education details coming soon</h3></li>`;
      return;
    }

    // Keep hero/about B.Tech summary fact tile in sync
    const btech = items.find((e) => e.is_current) || items[0];
    if (btech) {
      if (btech.score_value) setText('fact-cgpa', btech.score_value);
      if (btech.passing_year) setText('fact-year-sub', btech.passing_year);
      if (btech.department) setText('fact-degree-sub', btech.department);
    }

    list.innerHTML = items
      .map((item) => {
        const currentClass = item.is_current ? ' is-current' : '';
        const currentBadge = item.is_current ? `<span class="badge badge-accent">Current</span>` : '';
        const deptHtml = item.department ? `<p class="timeline-dept">${escapeHtml(item.department)}</p>` : '';
        const scoreHtml = item.score_value
          ? `<div class="timeline-score">
               <span class="score-label">${escapeHtml(item.score_label || 'Score')}</span>
               <span class="score-value mono">${escapeHtml(item.score_value)}</span>
             </div>`
          : '';
        return `
          <li class="timeline-item${currentClass} reveal">
            <div class="timeline-marker" aria-hidden="true"></div>
            <div class="timeline-card">
              <div class="timeline-meta">
                ${item.passing_year ? `<span class="timeline-year mono">${escapeHtml(item.passing_year)}</span>` : ''}
                ${currentBadge}
              </div>
              <h3 class="timeline-level">${escapeHtml(item.level)}</h3>
              <p class="timeline-institution">${escapeHtml(item.institution)}</p>
              ${deptHtml}
              ${scoreHtml}
            </div>
          </li>`;
      })
      .join('');
    observeReveals();
  }

  function setSectionVisible(sectionKey, isVisible) {
    const section = document.getElementById(sectionKey);
    if (section) section.hidden = !isVisible;
    document.querySelectorAll(`[data-nav-section="${sectionKey}"]`).forEach((link) => {
      link.hidden = !isVisible;
    });
  }

  function updateSectionNumberingAndRhythm() {
    const order = [
      { id: 'about', label: 'Profile' },
      { id: 'education', label: 'Academics' },
      { id: 'skills', label: 'Capabilities' },
      { id: 'projects', label: 'Work' },
      { id: 'certifications', label: 'Learning' },
      { id: 'contact', label: 'Get In Touch' },
    ];
    let num = 1;
    let visibleIdx = 0;
    order.forEach(({ id, label }) => {
      const sec = document.getElementById(id);
      if (!sec || sec.hidden) return;
      const kicker = document.getElementById(`kicker-${id}`) || sec.querySelector('.section-kicker');
      if (kicker) {
        const prefix = String(num).padStart(2, '0');
        kicker.textContent = `${prefix} · ${label}`;
      }
      // Alternating subtle background tint starting from Education
      sec.classList.toggle('section-tinted', visibleIdx % 2 === 1);
      num += 1;
      visibleIdx += 1;
    });
  }

  /* Render Technical Skills */
  function renderSkills(categories) {
    const container = document.getElementById('skills-container');
    if (!container) return;
    const populated = (categories || []).filter((c) => Array.isArray(c.skills) && c.skills.length > 0);
    if (populated.length === 0) {
      container.innerHTML = '';
      setSectionVisible('skills', false);
      return;
    }

    setSectionVisible('skills', true);
    container.innerHTML = populated
      .map((cat) => {
        const chips = cat.skills
          .map((skill) => `<span class="chip">${escapeHtml(skill)}</span>`)
          .join('');
        return `
          <article class="skill-card reveal">
            <h3>${escapeHtml(cat.name)}</h3>
            <div class="chip-list">${chips}</div>
          </article>`;
      })
      .join('');
    observeReveals();
  }

  /* Render Projects */
  function renderProjects(projects) {
    const container = document.getElementById('projects-container');
    if (!container) return;
    if (!Array.isArray(projects) || projects.length === 0) {
      container.innerHTML = '';
      setSectionVisible('projects', false);
      return;
    }

    setSectionVisible('projects', true);
    container.innerHTML = projects
      .map((proj) => {
        const gh = safeUrl(proj.github_url, false);
        const live = safeUrl(proj.live_url, false);
        const chips = (proj.tech_stack || [])
          .map((t) => `<span class="chip chip-accent">${escapeHtml(t)}</span>`)
          .join('');
        const statusBadge = proj.status
          ? `<span class="badge ${proj.featured ? 'badge-accent' : 'badge-neutral'}">${escapeHtml(proj.status)}</span>`
          : '';
        const linksHtml = (gh || live)
          ? `<div class="project-links">
               ${gh ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(gh)}" target="_blank" rel="noopener noreferrer">GitHub Repo ↗</a>` : ''}
               ${live ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(live)}" target="_blank" rel="noopener noreferrer">Live Demo ↗</a>` : ''}
             </div>`
          : '';

        return `
          <article class="project-card reveal">
            <div class="project-card-top">
              <span class="project-category">${escapeHtml(proj.category || 'Project')}</span>
              ${statusBadge}
            </div>
            <h3>${escapeHtml(proj.title)}</h3>
            ${proj.description ? `<p class="project-desc">${escapeHtml(proj.description)}</p>` : ''}
            ${chips ? `<div class="chip-list">${chips}</div>` : ''}
            ${linksHtml}
          </article>`;
      })
      .join('');
    observeReveals();
  }

  /* Certificate Modal */
  function openCertModal(cert) {
    const modal = document.getElementById('cert-modal');
    const title = document.getElementById('cert-modal-title');
    const subtitle = document.getElementById('cert-modal-subtitle');
    const body = document.getElementById('cert-modal-body');
    const dl = document.getElementById('cert-modal-download');
    const url = safeUrl(cert.file_url, true);
    if (!modal || !url) return;

    title.textContent = cert.title || 'Certificate';
    subtitle.textContent = [cert.issuer, cert.issue_date].filter(Boolean).join(' · ');
    dl.href = url;
    dl.download = cert.file_original_name || 'certificate';

    if (cert.file_kind === 'pdf') {
      body.innerHTML = `<iframe src="${escapeHtml(url)}" title="${escapeHtml(cert.title || 'Certificate PDF')}"></iframe>`;
    } else {
      body.innerHTML = `<img src="${escapeHtml(url)}" alt="${escapeHtml(cert.title || 'Certificate image')}" />`;
    }
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeCertModal() {
    const modal = document.getElementById('cert-modal');
    const body = document.getElementById('cert-modal-body');
    if (!modal) return;
    modal.hidden = true;
    if (body) body.innerHTML = '';
    document.body.style.overflow = '';
  }

  function initCertModal() {
    const modal = document.getElementById('cert-modal');
    const closeBtn = document.getElementById('cert-modal-close');
    if (closeBtn) closeBtn.addEventListener('click', closeCertModal);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeCertModal();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal && !modal.hidden) closeCertModal();
    });
  }

  /* Render Certifications */
  function renderCertifications(certs) {
    const container = document.getElementById('certifications-container');
    if (!container) return;
    if (!Array.isArray(certs) || certs.length === 0) {
      container.innerHTML = '';
      setSectionVisible('certifications', false);
      return;
    }

    setSectionVisible('certifications', true);
    container.innerHTML = certs
      .map((cert, idx) => {
        const fileUrl = safeUrl(cert.file_url, true);
        const credUrl = safeUrl(cert.credential_url, false);
        let previewHtml = '';
        if (fileUrl && cert.file_kind === 'image') {
          previewHtml = `<img class="cert-thumb" data-cert-idx="${idx}" src="${escapeHtml(fileUrl)}" alt="${escapeHtml(cert.title)} certificate" loading="lazy" />`;
        } else if (fileUrl && cert.file_kind === 'pdf') {
          previewHtml = `<div class="cert-thumb-pdf" data-cert-idx="${idx}" role="button" tabindex="0">📄 View PDF Certificate</div>`;
        }

        const actionsHtml = (fileUrl || credUrl)
          ? `<div class="cert-actions">
               ${fileUrl ? `<button type="button" class="btn btn-primary btn-sm" data-cert-idx="${idx}">View Certificate</button>` : ''}
               ${credUrl ? `<a class="btn btn-outline btn-sm" href="${escapeHtml(credUrl)}" target="_blank" rel="noopener noreferrer">Verify Credential ↗</a>` : ''}
             </div>`
          : '';

        return `
          <article class="cert-card reveal">
            ${previewHtml}
            <div class="cert-body">
              <div class="cert-meta">
                <span>${escapeHtml(cert.issue_date || '')}</span>
                ${cert.credential_id ? `<span class="mono">ID: ${escapeHtml(cert.credential_id)}</span>` : ''}
              </div>
              <h3>${escapeHtml(cert.title)}</h3>
              ${cert.issuer ? `<p class="cert-issuer">${escapeHtml(cert.issuer)}</p>` : ''}
              ${cert.description ? `<p class="cert-desc">${escapeHtml(cert.description)}</p>` : ''}
              ${actionsHtml}
            </div>
          </article>`;
      })
      .join('');

    container.querySelectorAll('[data-cert-idx]').forEach((el) => {
      const idx = Number(el.getAttribute('data-cert-idx'));
      const open = () => openCertModal(certs[idx]);
      el.addEventListener('click', open);
      if (el.getAttribute('role') === 'button') {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        });
      }
    });

    observeReveals();
  }

  /* Copy Email button */
  function initCopyEmail() {
    const btn = document.getElementById('copy-email-btn');
    const label = document.getElementById('copy-email-label');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(currentEmail);
        if (label) label.textContent = 'Copied!';
        showToast(`Copied ${currentEmail}`);
      } catch (_) {
        showToast(currentEmail);
      }
      setTimeout(() => {
        if (label) label.textContent = 'Copy Email';
      }, 2000);
    });
  }

  /* Load live portfolio data from backend */
  async function loadPortfolio() {
    try {
      const res = await fetch('/api/portfolio', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      renderProfile(data.profile);
      renderEducation(data.education);
      renderSkills(data.skill_categories);
      renderProjects(data.projects);
      renderCertifications(data.certifications);
      updateSectionNumberingAndRhythm();
    } catch (_) {
      updateSectionNumberingAndRhythm();
      // Static fallback stays gracefully visible if offline
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    initNavigation();
    initCertModal();
    initCopyEmail();
    observeReveals();
    loadPortfolio();
  });
})();
