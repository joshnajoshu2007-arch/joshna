(function () {
  'use strict';

  const DEFAULT_AVATAR = '/static/img/profile-default.png';

  let state = {
    csrfToken: '',
    username: '',
    portfolio: null,
  };

  // Interactive Photo Cropper state
  const cropState = {
    img: null,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    rotationDeg: 0,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    pendingBlobUrl: null,
  };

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
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
    } catch (_) {
      return '';
    }
    return '';
  }

  function showToast(message, isError = false) {
    const toast = document.getElementById('admin-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.toggle('is-error', isError);
    toast.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      toast.hidden = true;
    }, 3200);
  }

  async function apiRequest(url, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (state.csrfToken) {
      headers['X-CSRF-Token'] = state.csrfToken;
    }
    if (options.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.json);
      delete options.json;
    }
    const res = await fetch(url, Object.assign({ credentials: 'same-origin' }, options, { headers }));
    let data = {};
    try {
      data = await res.json();
    } catch (_) {}
    if (!res.ok) {
      if (res.status === 401 && !url.includes('/login') && !url.includes('/setup')) {
        showAuthScreen(true);
      }
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  /* Navigation Tabs */
  function switchTab(tabId) {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === 'tab-' + tabId);
    });
  }

  function initNavigation() {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    document.querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.goto));
    });
  }

  /* Modal Helpers */
  function openModal(title, htmlContent, onMount) {
    const modal = document.getElementById('editor-modal');
    document.getElementById('editor-modal-title').textContent = title;
    const body = document.getElementById('editor-modal-body');
    body.innerHTML = htmlContent;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (onMount) onMount(body);
  }

  function closeModal() {
    const modal = document.getElementById('editor-modal');
    modal.hidden = true;
    document.getElementById('editor-modal-body').innerHTML = '';
    document.body.style.overflow = '';
  }

  function initModal() {
    document.getElementById('editor-modal-close').addEventListener('click', closeModal);
    document.getElementById('editor-modal').addEventListener('click', (e) => {
      if (e.target.id === 'editor-modal') closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !document.getElementById('editor-modal').hidden) closeModal();
    });
  }

  /* Auth Gate */
  function showAuthScreen(configured) {
    document.getElementById('admin-shell').hidden = true;
    document.getElementById('auth-screen').hidden = false;
    const errEl = document.getElementById('auth-error');
    errEl.hidden = true;

    const heading = document.getElementById('auth-heading');
    const desc = document.getElementById('auth-description');
    const setupForm = document.getElementById('setup-form');
    const loginForm = document.getElementById('login-form');

    if (configured) {
      heading.textContent = 'Sign In';
      desc.textContent = 'Authenticate to manage your portfolio content, profile photo, projects, certifications, and resume.';
      setupForm.hidden = true;
      loginForm.hidden = false;
    } else {
      heading.textContent = 'First-Time Owner Setup';
      desc.textContent = 'Create your private owner account to lock and manage your portfolio dashboard. This screen appears only once.';
      setupForm.hidden = false;
      loginForm.hidden = true;
    }
  }

  function showDashboard() {
    document.getElementById('auth-screen').hidden = true;
    document.getElementById('admin-shell').hidden = false;
    document.getElementById('sidebar-user').textContent = `Owner · ${state.username}`;
    document.getElementById('acc-new-username').value = state.username;
  }

  function setAuthError(msg) {
    const errEl = document.getElementById('auth-error');
    if (!msg) {
      errEl.hidden = true;
      return;
    }
    errEl.textContent = msg;
    errEl.hidden = false;
  }

  function initAuthForms() {
    document.getElementById('setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const btn = document.getElementById('setup-submit');
      btn.disabled = true;
      try {
        const res = await apiRequest('/api/admin/setup', {
          method: 'POST',
          json: {
            username: document.getElementById('setup-username').value,
            password: document.getElementById('setup-password').value,
            confirm_password: document.getElementById('setup-confirm').value,
          },
        });
        state.csrfToken = res.csrf_token;
        state.username = res.username;
        showDashboard();
        await loadAdminPortfolio();
        showToast('Owner account created successfully.');
      } catch (err) {
        setAuthError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const btn = document.getElementById('login-submit');
      btn.disabled = true;
      try {
        const res = await apiRequest('/api/admin/login', {
          method: 'POST',
          json: {
            username: document.getElementById('login-username').value,
            password: document.getElementById('login-password').value,
          },
        });
        state.csrfToken = res.csrf_token;
        state.username = res.username;
        showDashboard();
        await loadAdminPortfolio();
        showToast('Signed in successfully.');
      } catch (err) {
        setAuthError(err.message);
      } finally {
        btn.disabled = false;
      }
    });

    document.getElementById('logout-btn').addEventListener('click', async () => {
      try {
        await apiRequest('/api/admin/logout', { method: 'POST' });
      } catch (_) {}
      state.csrfToken = '';
      state.portfolio = null;
      showAuthScreen(true);
      showToast('Signed out.');
    });
  }

  /* Render Everything */
  function renderAll(data) {
    state.portfolio = data;
    renderOverview(data);
    renderProfileForm(data.profile);
    renderPhotoPreviews(data.profile);
    renderEducationList(data.education);
    renderSkillsList(data.skill_categories);
    renderProjectsList(data.projects);
    renderCertificationsList(data.certifications);
    renderResumeSection(data.profile);
  }

  function renderOverview(data) {
    const p = data.profile;
    const totalSkills = (data.skill_categories || []).reduce((acc, c) => acc + (c.skills ? c.skills.length : 0), 0);
    const stats = [
      { label: 'Education', value: String((data.education || []).length), sub: 'Timeline entries' },
      { label: 'Skills', value: String(totalSkills), sub: `${(data.skill_categories || []).length} categories` },
      { label: 'Projects', value: String((data.projects || []).length), sub: 'Published items' },
      { label: 'Certifications', value: String((data.certifications || []).length), sub: 'Credentials' },
      { label: 'Profile Photo', value: p.has_custom_photo ? 'Custom' : 'Default', sub: p.has_custom_photo ? 'Uploaded photo' : 'Built-in default photo' },
      { label: 'Resume', value: p.resume_url ? 'Active' : 'None', sub: p.resume_url ? 'Visible publicly' : 'Not uploaded' },
      { label: 'Mobile Privacy', value: (p.show_mobile && p.mobile) ? 'Public' : 'Private', sub: (p.show_mobile && p.mobile) ? 'Displayed on site' : 'Hidden from visitors' },
    ];
    document.getElementById('overview-stats').innerHTML = stats
      .map((s) => `
        <div class="stat-card">
          <div class="stat-label">${escapeHtml(s.label)}</div>
          <div class="stat-value">${escapeHtml(s.value)}</div>
          <div class="stat-sub">${escapeHtml(s.sub)}</div>
        </div>`)
      .join('');
  }

  /* Profile & Privacy */
  function updateMobilePill() {
    const mobile = document.getElementById('prof-mobile').value.trim();
    const show = document.getElementById('prof-show-mobile').checked;
    const pill = document.getElementById('mobile-status-pill');
    if (show && mobile) {
      pill.textContent = 'Public';
      pill.classList.add('is-public');
    } else {
      pill.textContent = 'Private (Hidden)';
      pill.classList.remove('is-public');
    }
  }

  function renderProfileForm(p) {
    document.getElementById('sidebar-name').textContent = p.full_name || 'Owner';
    document.getElementById('prof-full-name').value = p.full_name || '';
    document.getElementById('prof-title').value = p.professional_title || '';
    document.getElementById('prof-location').value = p.location || '';
    document.getElementById('prof-interest').value = p.career_interest || '';
    document.getElementById('prof-email').value = p.email || '';
    document.getElementById('prof-github').value = p.github_url || '';
    document.getElementById('prof-linkedin').value = p.linkedin_url || '';
    document.getElementById('prof-introduction').value = p.introduction || '';
    document.getElementById('prof-mobile').value = p.mobile || '';
    document.getElementById('prof-show-mobile').checked = Boolean(p.show_mobile);
    updateMobilePill();
  }

  function initProfileForm() {
    document.getElementById('prof-mobile').addEventListener('input', updateMobilePill);
    document.getElementById('prof-show-mobile').addEventListener('change', updateMobilePill);

    document.getElementById('profile-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('profile-save-btn');
      btn.disabled = true;
      try {
        const res = await apiRequest('/api/admin/profile', {
          method: 'PUT',
          json: {
            full_name: document.getElementById('prof-full-name').value,
            professional_title: document.getElementById('prof-title').value,
            location: document.getElementById('prof-location').value,
            career_interest: document.getElementById('prof-interest').value,
            email: document.getElementById('prof-email').value,
            github_url: document.getElementById('prof-github').value,
            linkedin_url: document.getElementById('prof-linkedin').value,
            introduction: document.getElementById('prof-introduction').value,
            mobile: document.getElementById('prof-mobile').value,
            show_mobile: document.getElementById('prof-show-mobile').checked,
          },
        });
        renderAll(res.data);
        showToast('Profile saved and updated live.');
      } catch (err) {
        showToast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* Interactive Profile Photo Crop & Adjust */
  function renderPhotoPreviews(p) {
    const url = safeUrl(p.photo_url, true) || DEFAULT_AVATAR;
    document.getElementById('sidebar-avatar').src = url;
    if (!cropState.img) {
      document.getElementById('photo-preview-hero').src = url;
      document.getElementById('photo-preview-nav').src = url;
    }
    document.getElementById('photo-reset-default-btn').disabled = !p.has_custom_photo;
  }

  function drawCropCanvas() {
    const canvas = document.getElementById('crop-canvas');
    if (!canvas || !cropState.img) return;
    const ctx = canvas.getContext('2d');
    const size = canvas.width;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#182025';
    ctx.fillRect(0, 0, size, size);

    const img = cropState.img;
    const rotRad = (cropState.rotationDeg * Math.PI) / 180;
    const isRotated = Math.abs(cropState.rotationDeg % 180) === 90;
    const natW = isRotated ? img.naturalHeight : img.naturalWidth;
    const natH = isRotated ? img.naturalWidth : img.naturalHeight;

    // Fit image to cover canvas squarely
    const baseScale = Math.max(size / natW, size / natH);
    const scale = baseScale * cropState.zoom;

    ctx.save();
    ctx.translate(size / 2 + cropState.offsetX, size / 2 + cropState.offsetY);
    ctx.rotate(rotRad);
    ctx.scale(scale, scale);
    ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
    ctx.restore();

    // Update live miniature previews from cropped canvas region
    updateLivePreviewFromCanvas();
  }

  function updateLivePreviewFromCanvas() {
    const canvas = document.getElementById('crop-canvas');
    if (!canvas || !cropState.img) return;
    const guideMargin = 14;
    const cropSize = canvas.width - guideMargin * 2;
    const previewCanvas = document.createElement('canvas');
    previewCanvas.width = 256;
    previewCanvas.height = 256;
    const pctx = previewCanvas.getContext('2d');
    pctx.drawImage(canvas, guideMargin, guideMargin, cropSize, cropSize, 0, 0, 256, 256);
    const dataUrl = previewCanvas.toDataURL('image/png');
    document.getElementById('photo-preview-hero').src = dataUrl;
    document.getElementById('photo-preview-nav').src = dataUrl;
  }

  function exportCroppedBlob() {
    return new Promise((resolve, reject) => {
      if (!cropState.img) {
        reject(new Error('No image loaded.'));
        return;
      }
      const outSize = 640;
      const srcCanvas = document.getElementById('crop-canvas');
      const guideMargin = 14;
      const cropRegion = srcCanvas.width - guideMargin * 2;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = outSize;
      outCanvas.height = outSize;
      const ctx = outCanvas.getContext('2d');

      const img = cropState.img;
      const rotRad = (cropState.rotationDeg * Math.PI) / 180;
      const isRotated = Math.abs(cropState.rotationDeg % 180) === 90;
      const natW = isRotated ? img.naturalHeight : img.naturalWidth;
      const natH = isRotated ? img.naturalWidth : img.naturalHeight;

      const ratio = outSize / cropRegion;
      const baseScale = Math.max(srcCanvas.width / natW, srcCanvas.width / natH);
      const scale = baseScale * cropState.zoom * ratio;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outSize, outSize);
      ctx.save();
      ctx.translate(
        outSize / 2 + cropState.offsetX * ratio,
        outSize / 2 + cropState.offsetY * ratio
      );
      ctx.rotate(rotRad);
      ctx.scale(scale, scale);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
      ctx.restore();

      outCanvas.toBlob((blob) => {
        if (!blob) reject(new Error('Failed to render cropped image.'));
        else resolve(blob);
      }, 'image/png', 0.94);
    });
  }

  function resetCropperUI() {
    cropState.img = null;
    cropState.zoom = 1;
    cropState.offsetX = 0;
    cropState.offsetY = 0;
    cropState.rotationDeg = 0;
    if (cropState.pendingBlobUrl) {
      URL.revokeObjectURL(cropState.pendingBlobUrl);
      cropState.pendingBlobUrl = null;
    }
    document.getElementById('crop-zoom').value = '1';
    document.getElementById('crop-zoom-val').textContent = '1.00×';
    document.getElementById('cropper-stage').hidden = true;
    document.getElementById('photo-empty-hint').hidden = false;
    document.getElementById('photo-file-input').value = '';
    if (state.portfolio) {
      renderPhotoPreviews(state.portfolio.profile);
    }
  }

  function loadPhotoIntoCropper(file) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      showToast('Please select a PNG, JPG, or WebP image.', true);
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      showToast('Image must be smaller than 8 MB.', true);
      return;
    }
    if (cropState.pendingBlobUrl) URL.revokeObjectURL(cropState.pendingBlobUrl);
    const objUrl = URL.createObjectURL(file);
    cropState.pendingBlobUrl = objUrl;

    const img = new Image();
    img.onload = () => {
      cropState.img = img;
      cropState.zoom = 1;
      cropState.offsetX = 0;
      cropState.offsetY = 0;
      cropState.rotationDeg = 0;
      document.getElementById('crop-zoom').value = '1';
      document.getElementById('crop-zoom-val').textContent = '1.00×';
      document.getElementById('photo-empty-hint').hidden = true;
      document.getElementById('cropper-stage').hidden = false;
      drawCropCanvas();
    };
    img.onerror = () => {
      showToast('Could not read image file.', true);
      resetCropperUI();
    };
    img.src = objUrl;
  }

  function initPhotoManager() {
    const fileInput = document.getElementById('photo-file-input');
    const dropzone = document.getElementById('photo-dropzone');
    const canvas = document.getElementById('crop-canvas');

    document.getElementById('photo-upload-trigger').addEventListener('click', () => fileInput.click());
    document.getElementById('photo-replace-btn').addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', (e) => loadPhotoIntoCropper(e.target.files[0]));

    // Drag & Drop file upload
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        loadPhotoIntoCropper(e.dataTransfer.files[0]);
      }
    });

    // Zoom slider
    document.getElementById('crop-zoom').addEventListener('input', (e) => {
      cropState.zoom = parseFloat(e.target.value) || 1;
      document.getElementById('crop-zoom-val').textContent = cropState.zoom.toFixed(2) + '×';
      drawCropCanvas();
    });

    // Rotate & Center
    document.getElementById('crop-rotate-left').addEventListener('click', () => {
      cropState.rotationDeg = (cropState.rotationDeg - 90) % 360;
      drawCropCanvas();
    });
    document.getElementById('crop-rotate-right').addEventListener('click', () => {
      cropState.rotationDeg = (cropState.rotationDeg + 90) % 360;
      drawCropCanvas();
    });
    document.getElementById('crop-reset-pos').addEventListener('click', () => {
      cropState.offsetX = 0;
      cropState.offsetY = 0;
      cropState.zoom = 1;
      document.getElementById('crop-zoom').value = '1';
      document.getElementById('crop-zoom-val').textContent = '1.00×';
      drawCropCanvas();
    });

    // Pointer Drag to Pan
    const startDrag = (x, y) => {
      if (!cropState.img) return;
      cropState.dragging = true;
      cropState.dragStartX = x - cropState.offsetX;
      cropState.dragStartY = y - cropState.offsetY;
    };
    const moveDrag = (x, y) => {
      if (!cropState.dragging || !cropState.img) return;
      cropState.offsetX = x - cropState.dragStartX;
      cropState.offsetY = y - cropState.dragStartY;
      drawCropCanvas();
    };
    const endDrag = () => {
      cropState.dragging = false;
    };

    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      startDrag(e.clientX, e.clientY);
    });
    canvas.addEventListener('pointermove', (e) => moveDrag(e.clientX, e.clientY));
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);

    // Save Cropped Photo
    document.getElementById('photo-save-btn').addEventListener('click', async () => {
      const btn = document.getElementById('photo-save-btn');
      btn.disabled = true;
      try {
        const blob = await exportCroppedBlob();
        const fd = new FormData();
        fd.append('photo', blob, 'profile.png');
        const res = await apiRequest('/api/admin/photo', { method: 'POST', body: fd });
        resetCropperUI();
        renderAll(res.data);
        showToast('Profile photograph saved and updated across the website!');
      } catch (err) {
        showToast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    });

    // Cancel Changes
    document.getElementById('photo-cancel-btn').addEventListener('click', () => {
      resetCropperUI();
      showToast('Photo changes discarded.');
    });

    // Reset to Default Avatar
    document.getElementById('photo-reset-default-btn').addEventListener('click', async () => {
      if (!confirm('Reset your profile photograph back to the default profile photo?')) return;
      try {
        const res = await apiRequest('/api/admin/photo', { method: 'DELETE' });
        resetCropperUI();
        renderAll(res.data);
        showToast('Reset to default profile photograph.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  /* Education CRUD */
  function renderEducationList(items) {
    const container = document.getElementById('education-list');
    if (!items || items.length === 0) {
      container.innerHTML = `<div class="empty-admin">No education entries yet. Click "+ Add Education" to add one.</div>`;
      return;
    }
    container.innerHTML = items
      .map((item) => `
        <div class="item-card">
          <div class="item-main">
            <h3>${escapeHtml(item.level)} ${item.is_current ? '<span class="chip chip-accent">Current</span>' : ''}</h3>
            <p class="item-sub">${escapeHtml(item.institution)}</p>
            ${item.department ? `<p class="muted small">${escapeHtml(item.department)}</p>` : ''}
            <div class="item-chips">
              ${item.passing_year ? `<span class="chip mono">${escapeHtml(item.passing_year)}</span>` : ''}
              ${item.score_value ? `<span class="chip mono">${escapeHtml(item.score_label || 'Score')}: ${escapeHtml(item.score_value)}</span>` : ''}
              <span class="chip">Order: ${escapeHtml(item.sort_order)}</span>
            </div>
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-edu="${item.id}">Edit</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-edu="${item.id}">Delete</button>
          </div>
        </div>`)
      .join('');

    container.querySelectorAll('[data-edit-edu]').forEach((btn) => {
      const id = Number(btn.dataset.editEdu);
      const item = items.find((e) => e.id === id);
      btn.addEventListener('click', () => openEducationModal(item));
    });
    container.querySelectorAll('[data-del-edu]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this education entry?')) return;
        try {
          const res = await apiRequest(`/api/admin/education/${btn.dataset.delEdu}`, { method: 'DELETE' });
          renderAll(res.data);
          showToast('Education entry deleted.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function openEducationModal(existing = null) {
    const html = `
      <form id="modal-edu-form" class="form-grid">
        <div class="field">
          <label for="edu-level">Level / Degree *</label>
          <input id="edu-level" type="text" required value="${escapeHtml(existing?.level || '')}" placeholder="e.g. B.Tech, Intermediate" />
        </div>
        <div class="field">
          <label for="edu-year">Passing Year / Current Year</label>
          <input id="edu-year" type="text" value="${escapeHtml(existing?.passing_year || '')}" placeholder="e.g. 2025 or 2nd Year" />
        </div>
        <div class="field field-full">
          <label for="edu-inst">School / College *</label>
          <input id="edu-inst" type="text" required value="${escapeHtml(existing?.institution || '')}" />
        </div>
        <div class="field field-full">
          <label for="edu-dept">Department / Stream (optional)</label>
          <input id="edu-dept" type="text" value="${escapeHtml(existing?.department || '')}" placeholder="e.g. CSE – Artificial Intelligence & Data Science" />
        </div>
        <div class="field">
          <label for="edu-score-label">Score Label</label>
          <input id="edu-score-label" type="text" value="${escapeHtml(existing?.score_label || '')}" placeholder="e.g. CGPA or Marks" />
        </div>
        <div class="field">
          <label for="edu-score-val">Score Value</label>
          <input id="edu-score-val" type="text" value="${escapeHtml(existing?.score_value || '')}" placeholder="e.g. 9.0 or 957" />
        </div>
        <div class="field">
          <label for="edu-order">Sort Order (lower shows first)</label>
          <input id="edu-order" type="number" value="${escapeHtml(existing?.sort_order ?? 1)}" />
        </div>
        <label class="toggle-row" for="edu-current">
          <input id="edu-current" type="checkbox" ${existing?.is_current ? 'checked' : ''} />
          <span>Mark as Current</span>
        </label>
        <div class="field-full form-actions">
          <button type="button" class="btn btn-outline" id="modal-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Add Entry'}</button>
        </div>
      </form>`;

    openModal(existing ? 'Edit Education Entry' : 'Add Education Entry', html, (body) => {
      body.querySelector('#modal-cancel').addEventListener('click', closeModal);
      body.querySelector('#modal-edu-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          level: body.querySelector('#edu-level').value,
          passing_year: body.querySelector('#edu-year').value,
          institution: body.querySelector('#edu-inst').value,
          department: body.querySelector('#edu-dept').value,
          score_label: body.querySelector('#edu-score-label').value,
          score_value: body.querySelector('#edu-score-val').value,
          sort_order: Number(body.querySelector('#edu-order').value || 0),
          is_current: body.querySelector('#edu-current').checked,
        };
        try {
          const res = await apiRequest(
            existing ? `/api/admin/education/${existing.id}` : '/api/admin/education',
            { method: existing ? 'PUT' : 'POST', json: payload }
          );
          closeModal();
          renderAll(res.data);
          showToast(existing ? 'Education entry updated.' : 'Education entry added.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  /* Technical Skills CRUD */
  function renderSkillsList(categories) {
    const container = document.getElementById('skills-list');
    if (!categories || categories.length === 0) {
      container.innerHTML = `<div class="empty-admin">No technical skills added yet. Add categories whenever you are ready — nothing is pre-filled or invented.</div>`;
      return;
    }
    container.innerHTML = categories
      .map((cat) => `
        <div class="item-card">
          <div class="item-main">
            <h3>${escapeHtml(cat.name)}</h3>
            <div class="item-chips">
              ${(cat.skills || []).map((s) => `<span class="chip chip-accent">${escapeHtml(s)}</span>`).join('') || '<span class="muted small">No skills yet</span>'}
            </div>
          </div>
          <div class="item-actions">
            <button type="button" class="btn btn-outline btn-sm" data-edit-skill="${cat.id}">Edit</button>
            <button type="button" class="btn btn-danger-outline btn-sm" data-del-skill="${cat.id}">Delete</button>
          </div>
        </div>`)
      .join('');

    container.querySelectorAll('[data-edit-skill]').forEach((btn) => {
      const id = Number(btn.dataset.editSkill);
      btn.addEventListener('click', () => openSkillModal(categories.find((c) => c.id === id)));
    });
    container.querySelectorAll('[data-del-skill]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this skill category?')) return;
        try {
          const res = await apiRequest(`/api/admin/skills/${btn.dataset.delSkill}`, { method: 'DELETE' });
          renderAll(res.data);
          showToast('Skill category deleted.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function openSkillModal(existing = null) {
    const skillsStr = existing && Array.isArray(existing.skills) ? existing.skills.join(', ') : '';
    const html = `
      <form id="modal-skill-form">
        <div class="field">
          <label for="skill-name">Category Name *</label>
          <input id="skill-name" type="text" required value="${escapeHtml(existing?.name || '')}" placeholder="e.g. Software Testing, Programming, Tools" />
        </div>
        <div class="field">
          <label for="skill-items">Skills (comma or new-line separated)</label>
          <textarea id="skill-items" rows="4" placeholder="Enter each skill separated by commas">${escapeHtml(skillsStr)}</textarea>
        </div>
        <div class="field">
          <label for="skill-order">Sort Order</label>
          <input id="skill-order" type="number" value="${escapeHtml(existing?.sort_order ?? 0)}" />
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" id="modal-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Add Category'}</button>
        </div>
      </form>`;

    openModal(existing ? 'Edit Skill Category' : 'Add Skill Category', html, (body) => {
      body.querySelector('#modal-cancel').addEventListener('click', closeModal);
      body.querySelector('#modal-skill-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const res = await apiRequest(
            existing ? `/api/admin/skills/${existing.id}` : '/api/admin/skills',
            {
              method: existing ? 'PUT' : 'POST',
              json: {
                name: body.querySelector('#skill-name').value,
                skills: body.querySelector('#skill-items').value,
                sort_order: Number(body.querySelector('#skill-order').value || 0),
              },
            }
          );
          closeModal();
          renderAll(res.data);
          showToast(existing ? 'Skill category updated.' : 'Skill category added.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  /* Projects CRUD */
  function renderProjectsList(projects) {
    const container = document.getElementById('projects-list');
    if (!projects || projects.length === 0) {
      container.innerHTML = `<div class="empty-admin">No projects published yet. Click "+ Add Project" to add your first project with GitHub and live links.</div>`;
      return;
    }
    container.innerHTML = projects
      .map((p) => {
        const gh = safeUrl(p.github_url, false);
        const live = safeUrl(p.live_url, false);
        return `
          <div class="item-card">
            <div class="item-main">
              <h3>${escapeHtml(p.title)} ${p.featured ? '<span class="chip chip-accent">Featured</span>' : ''}</h3>
              <p class="item-sub">${escapeHtml(p.category || 'Project')} · ${escapeHtml(p.status || 'Completed')}</p>
              ${p.description ? `<p class="muted small" style="margin-top:6px;">${escapeHtml(p.description)}</p>` : ''}
              <div class="item-chips">
                ${(p.tech_stack || []).map((t) => `<span class="chip">${escapeHtml(t)}</span>`).join('')}
                ${gh ? `<a class="chip chip-accent" href="${escapeHtml(gh)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>` : ''}
                ${live ? `<a class="chip chip-accent" href="${escapeHtml(live)}" target="_blank" rel="noopener noreferrer">Live Demo ↗</a>` : ''}
              </div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-outline btn-sm" data-edit-proj="${p.id}">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-del-proj="${p.id}">Delete</button>
            </div>
          </div>`;
      })
      .join('');

    container.querySelectorAll('[data-edit-proj]').forEach((btn) => {
      const id = Number(btn.dataset.editProj);
      btn.addEventListener('click', () => openProjectModal(projects.find((p) => p.id === id)));
    });
    container.querySelectorAll('[data-del-proj]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this project?')) return;
        try {
          const res = await apiRequest(`/api/admin/projects/${btn.dataset.delProj}`, { method: 'DELETE' });
          renderAll(res.data);
          showToast('Project deleted.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function openProjectModal(existing = null) {
    const stackStr = existing && Array.isArray(existing.tech_stack) ? existing.tech_stack.join(', ') : '';
    const html = `
      <form id="modal-proj-form" class="form-grid">
        <div class="field field-full">
          <label for="proj-title">Project Title *</label>
          <input id="proj-title" type="text" required value="${escapeHtml(existing?.title || '')}" />
        </div>
        <div class="field">
          <label for="proj-cat">Category</label>
          <input id="proj-cat" type="text" value="${escapeHtml(existing?.category || '')}" placeholder="e.g. Software Testing, Web App" />
        </div>
        <div class="field">
          <label for="proj-status">Status</label>
          <input id="proj-status" type="text" value="${escapeHtml(existing?.status || 'Completed')}" placeholder="e.g. Completed, In Progress" />
        </div>
        <div class="field field-full">
          <label for="proj-desc">Description</label>
          <textarea id="proj-desc" rows="4">${escapeHtml(existing?.description || '')}</textarea>
        </div>
        <div class="field field-full">
          <label for="proj-stack">Tech Stack / Tools (comma separated)</label>
          <input id="proj-stack" type="text" value="${escapeHtml(stackStr)}" placeholder="e.g. Selenium, Python, Git" />
        </div>
        <div class="field">
          <label for="proj-github">GitHub Repository URL</label>
          <input id="proj-github" type="url" value="${escapeHtml(existing?.github_url || '')}" placeholder="https://github.com/..." />
        </div>
        <div class="field">
          <label for="proj-live">Live Deployment URL</label>
          <input id="proj-live" type="url" value="${escapeHtml(existing?.live_url || '')}" placeholder="https://..." />
        </div>
        <div class="field">
          <label for="proj-order">Sort Order</label>
          <input id="proj-order" type="number" value="${escapeHtml(existing?.sort_order ?? 0)}" />
        </div>
        <label class="toggle-row" for="proj-featured">
          <input id="proj-featured" type="checkbox" ${existing?.featured ? 'checked' : ''} />
          <span>Feature at top</span>
        </label>
        <div class="field-full form-actions">
          <button type="button" class="btn btn-outline" id="modal-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Add Project'}</button>
        </div>
      </form>`;

    openModal(existing ? 'Edit Project' : 'Add Project', html, (body) => {
      body.querySelector('#modal-cancel').addEventListener('click', closeModal);
      body.querySelector('#modal-proj-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          title: body.querySelector('#proj-title').value,
          category: body.querySelector('#proj-cat').value,
          status: body.querySelector('#proj-status').value,
          description: body.querySelector('#proj-desc').value,
          tech_stack: body.querySelector('#proj-stack').value,
          github_url: body.querySelector('#proj-github').value,
          live_url: body.querySelector('#proj-live').value,
          sort_order: Number(body.querySelector('#proj-order').value || 0),
          featured: body.querySelector('#proj-featured').checked,
        };
        try {
          const res = await apiRequest(
            existing ? `/api/admin/projects/${existing.id}` : '/api/admin/projects',
            { method: existing ? 'PUT' : 'POST', json: payload }
          );
          closeModal();
          renderAll(res.data);
          showToast(existing ? 'Project updated.' : 'Project added.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  /* Certifications CRUD + File Upload (PDF / Image) */
  function renderCertificationsList(certs) {
    const container = document.getElementById('certs-list');
    if (!certs || certs.length === 0) {
      container.innerHTML = `<div class="empty-admin">No certifications added yet. Click "+ Add Certification" to add credentials and attach PDF or image files.</div>`;
      return;
    }
    container.innerHTML = certs
      .map((c) => {
        const fileUrl = safeUrl(c.file_url, true);
        const credUrl = safeUrl(c.credential_url, false);
        const thumbHtml = fileUrl && c.file_kind === 'image'
          ? `<img class="cert-thumb-inline" src="${escapeHtml(fileUrl)}" alt="${escapeHtml(c.title)}" />`
          : '';
        const pdfBadge = fileUrl && c.file_kind === 'pdf'
          ? `<a class="cert-pdf-badge" href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener noreferrer">📄 ${escapeHtml(c.file_original_name || 'Certificate.pdf')}</a>`
          : '';

        return `
          <div class="item-card">
            ${thumbHtml}
            <div class="item-main">
              <h3>${escapeHtml(c.title)}</h3>
              <p class="item-sub">${escapeHtml([c.issuer, c.issue_date].filter(Boolean).join(' · ') || 'Certification')}</p>
              ${c.credential_id ? `<p class="muted small mono">ID: ${escapeHtml(c.credential_id)}</p>` : ''}
              ${pdfBadge}
              <div class="item-chips">
                ${fileUrl ? `<a class="chip chip-accent" href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener noreferrer">View File ↗</a>` : '<span class="chip">No file attached</span>'}
                ${credUrl ? `<a class="chip chip-accent" href="${escapeHtml(credUrl)}" target="_blank" rel="noopener noreferrer">Verify URL ↗</a>` : ''}
              </div>
            </div>
            <div class="item-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-upload-cert="${c.id}">${fileUrl ? 'Replace File' : 'Upload File'}</button>
              ${fileUrl ? `<button type="button" class="btn btn-outline btn-sm" data-delfile-cert="${c.id}">Remove File</button>` : ''}
              <button type="button" class="btn btn-outline btn-sm" data-edit-cert="${c.id}">Edit</button>
              <button type="button" class="btn btn-danger-outline btn-sm" data-del-cert="${c.id}">Delete</button>
            </div>
          </div>`;
      })
      .join('');

    container.querySelectorAll('[data-edit-cert]').forEach((btn) => {
      const id = Number(btn.dataset.editCert);
      btn.addEventListener('click', () => openCertModal(certs.find((c) => c.id === id)));
    });
    container.querySelectorAll('[data-del-cert]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Delete this certification and any attached file?')) return;
        try {
          const res = await apiRequest(`/api/admin/certifications/${btn.dataset.delCert}`, { method: 'DELETE' });
          renderAll(res.data);
          showToast('Certification deleted.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
    container.querySelectorAll('[data-delfile-cert]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Remove the attached certificate file?')) return;
        try {
          const res = await apiRequest(`/api/admin/certifications/${btn.dataset.delfileCert}/file`, { method: 'DELETE' });
          renderAll(res.data);
          showToast('Certificate file removed.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
    container.querySelectorAll('[data-upload-cert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp';
        input.addEventListener('change', async () => {
          const file = input.files[0];
          if (!file) return;
          const fd = new FormData();
          fd.append('file', file);
          try {
            const res = await apiRequest(`/api/admin/certifications/${btn.dataset.uploadCert}/file`, {
              method: 'POST',
              body: fd,
            });
            renderAll(res.data);
            showToast('Certificate file uploaded.');
          } catch (err) {
            showToast(err.message, true);
          }
        });
        input.click();
      });
    });
  }

  function openCertModal(existing = null) {
    const html = `
      <form id="modal-cert-form" class="form-grid">
        <div class="field field-full">
          <label for="cert-title">Certification Title *</label>
          <input id="cert-title" type="text" required value="${escapeHtml(existing?.title || '')}" />
        </div>
        <div class="field">
          <label for="cert-issuer">Issuing Organization</label>
          <input id="cert-issuer" type="text" value="${escapeHtml(existing?.issuer || '')}" />
        </div>
        <div class="field">
          <label for="cert-date">Issue Date</label>
          <input id="cert-date" type="text" value="${escapeHtml(existing?.issue_date || '')}" placeholder="e.g. June 2026" />
        </div>
        <div class="field">
          <label for="cert-id">Credential ID (optional)</label>
          <input id="cert-id" type="text" value="${escapeHtml(existing?.credential_id || '')}" />
        </div>
        <div class="field">
          <label for="cert-url">Verification URL (optional)</label>
          <input id="cert-url" type="url" value="${escapeHtml(existing?.credential_url || '')}" placeholder="https://..." />
        </div>
        <div class="field field-full">
          <label for="cert-desc">Description (optional)</label>
          <textarea id="cert-desc" rows="3">${escapeHtml(existing?.description || '')}</textarea>
        </div>
        <div class="field field-full">
          <label for="cert-file">${existing?.file_url ? 'Replace Certificate File (PDF / Image)' : 'Attach Certificate File (PDF / Image, optional)'}</label>
          <input id="cert-file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp,.pdf,.png,.jpg,.jpeg,.webp" />
        </div>
        <div class="field">
          <label for="cert-order">Sort Order</label>
          <input id="cert-order" type="number" value="${escapeHtml(existing?.sort_order ?? 0)}" />
        </div>
        <div class="field-full form-actions">
          <button type="button" class="btn btn-outline" id="modal-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${existing ? 'Save Changes' : 'Add Certification'}</button>
        </div>
      </form>`;

    openModal(existing ? 'Edit Certification' : 'Add Certification', html, (body) => {
      body.querySelector('#modal-cancel').addEventListener('click', closeModal);
      body.querySelector('#modal-cert-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
          title: body.querySelector('#cert-title').value,
          issuer: body.querySelector('#cert-issuer').value,
          issue_date: body.querySelector('#cert-date').value,
          credential_id: body.querySelector('#cert-id').value,
          credential_url: body.querySelector('#cert-url').value,
          description: body.querySelector('#cert-desc').value,
          sort_order: Number(body.querySelector('#cert-order').value || 0),
        };
        try {
          const res = await apiRequest(
            existing ? `/api/admin/certifications/${existing.id}` : '/api/admin/certifications',
            { method: existing ? 'PUT' : 'POST', json: payload }
          );
          const certId = existing ? existing.id : res.id;
          let latestData = res.data;

          const fileInput = body.querySelector('#cert-file');
          if (fileInput.files && fileInput.files[0] && certId) {
            const fd = new FormData();
            fd.append('file', fileInput.files[0]);
            const upRes = await apiRequest(`/api/admin/certifications/${certId}/file`, {
              method: 'POST',
              body: fd,
            });
            latestData = upRes.data;
          }
          closeModal();
          renderAll(latestData);
          showToast(existing ? 'Certification updated.' : 'Certification added.');
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  /* Resume Manager */
  function renderResumeSection(p) {
    const box = document.getElementById('resume-current-box');
    const delBtn = document.getElementById('resume-delete-btn');
    const uploadBtn = document.getElementById('resume-upload-btn');
    const url = safeUrl(p.resume_url, true);

    if (url) {
      box.innerHTML = `
        <div>
          <strong>📄 ${escapeHtml(p.resume_original_name || 'Resume.pdf')}</strong>
          <p class="muted small">Publicly visible on your portfolio hero section.</p>
        </div>
        <a class="btn btn-outline btn-sm" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Open / Preview ↗</a>`;
      delBtn.hidden = false;
      uploadBtn.textContent = 'Replace PDF Resume';
    } else {
      box.innerHTML = `
        <div>
          <strong>No resume uploaded yet</strong>
          <p class="muted small">The Resume button stays hidden on the public website until you upload a PDF.</p>
        </div>`;
      delBtn.hidden = true;
      uploadBtn.textContent = 'Upload PDF Resume';
    }
  }

  function initResumeManager() {
    const input = document.getElementById('resume-file-input');
    document.getElementById('resume-upload-btn').addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('resume', file);
      try {
        const res = await apiRequest('/api/admin/resume', { method: 'POST', body: fd });
        input.value = '';
        renderAll(res.data);
        showToast('Resume uploaded and published!');
      } catch (err) {
        showToast(err.message, true);
      }
    });

    document.getElementById('resume-delete-btn').addEventListener('click', async () => {
      if (!confirm('Remove your uploaded resume from the website?')) return;
      try {
        const res = await apiRequest('/api/admin/resume', { method: 'DELETE' });
        renderAll(res.data);
        showToast('Resume removed.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  /* Account Credentials Form */
  function initAccountForm() {
    document.getElementById('account-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await apiRequest('/api/admin/account', {
          method: 'POST',
          json: {
            current_password: document.getElementById('acc-current-pw').value,
            new_username: document.getElementById('acc-new-username').value,
            new_password: document.getElementById('acc-new-pw').value,
            confirm_password: document.getElementById('acc-confirm-pw').value,
          },
        });
        state.username = res.username;
        document.getElementById('sidebar-user').textContent = `Owner · ${state.username}`;
        document.getElementById('acc-current-pw').value = '';
        document.getElementById('acc-new-pw').value = '';
        document.getElementById('acc-confirm-pw').value = '';
        showToast('Owner credentials updated.');
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  async function loadAdminPortfolio() {
    const data = await apiRequest('/api/admin/portfolio');
    renderAll(data);
  }

  async function bootstrap() {
    initNavigation();
    initModal();
    initAuthForms();
    initProfileForm();
    initPhotoManager();
    initResumeManager();
    initAccountForm();

    document.getElementById('add-education-btn').addEventListener('click', () => openEducationModal(null));
    document.getElementById('add-skill-btn').addEventListener('click', () => openSkillModal(null));
    document.getElementById('add-project-btn').addEventListener('click', () => openProjectModal(null));
    document.getElementById('add-cert-btn').addEventListener('click', () => openCertModal(null));

    try {
      const status = await apiRequest('/api/admin/status');
      if (status.authenticated) {
        state.csrfToken = status.csrf_token;
        state.username = status.username;
        showDashboard();
        await loadAdminPortfolio();
      } else {
        showAuthScreen(Boolean(status.configured));
      }
    } catch (err) {
      showAuthScreen(true);
      setAuthError('Could not connect to portfolio server.');
    }
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
