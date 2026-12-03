/* 中文版阅读页：加载 中文版/ 的 Markdown，用 marked 渲染，侧栏从 window.PHASES 生成 */
(function () {
  'use strict';

  var content = document.getElementById('content');
  var sidebar = document.getElementById('sidebarInner');
  var phases = window.PHASES || [];
  var cards = [];
  var meta = { phases: {}, lessons: {}, descs: {} };

  /* 把课程数据里的英文标题替换为中文版 README 中的中文标题 */
  function localize() {
    phases.forEach(function (p, i) {
      var key = String(i).padStart(2, '0');
      if (meta.phases[key]) p.name = meta.phases[key];
      if (meta.descs[p.id]) p.desc = meta.descs[p.id];
      (p.lessons || []).forEach(function (l) {
        if (meta.lessons[l.path]) l.title = meta.lessons[l.path];
      });
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function buildSidebar() {
    var html = '<h3>开始</h3><ul>' +
      '<li><a href="#/readme">课程说明（README）</a></li>' +
      '<li><a href="#/phases">课程目录</a></li>' +
      '<li><a href="#/interviews">面试题库</a></li></ul>';

    html += '<h3>课程 · 16 阶段</h3>';
    phases.forEach(function (p) {
      html += '<div class="zh-phase"><a href="#/phase/' + encodeURIComponent(p.id) + '">' +
        '<span class="zh-num">' + esc(p.index != null ? String(p.index).padStart(2, '0') : '') + '</span>' + esc(p.name) +
        ' <span class="zh-num">' + (p.published || 0) + '</span></a><ul>';
      p.lessons.forEach(function (l) {
        html += '<li><a href="#/lesson/' + encodeURIComponent(l.path) + '">' +
          '<span class="zh-num">' + esc(l.num) + '</span>' + esc(l.title) + '</a></li>';
      });
      html += '</ul></div>';
    });
    sidebar.innerHTML = html;
  }

  function setActive(hash) {
    var links = sidebar.querySelectorAll('a');
    for (var i = 0; i < links.length; i++) {
      links[i].classList.toggle('active', links[i].getAttribute('href') === hash);
    }
  }

  function banner(label, href) {
    return '<div class="zh-banner"><span>' + label + '</span><a href="' + href + '">查看英文原版 →</a></div>';
  }

  function renderMarkdown(md) {
    if (window.marked) {
      window.marked.use({ gfm: true, breaks: false });
      return window.marked.parse(md);
    }
    return '<pre>' + esc(md) + '</pre>';
  }

  function highlight() {
    if (window.hljs) {
      var blocks = content.querySelectorAll('pre code');
      for (var i = 0; i < blocks.length; i++) window.hljs.highlightElement(blocks[i]);
    }
  }

  /* 中文文档里的相对链接指向 中文版/ 内的 md，转到本站 hash 路由 */
  function fixLinks() {
    var links = content.querySelectorAll('a[href]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var href = a.getAttribute('href');
      if (!href || /^(https?:|#|\/|mailto:)/.test(href)) continue;
      var clean = href.replace(/^\.\//, '');
      var m = clean.match(/^phases\/([^/]+)\/([^/]+)\/docs\/zh\.md/);
      if (m) {
        a.setAttribute('href', '#/lesson/phases/' + m[1] + '/' + m[2]);
        continue;
      }
      var pm = clean.match(/^phases\/([^/]+)\/README\.md$/);
      if (pm) { a.setAttribute('href', '#/phase/' + pm[1]); continue; }
      if (/^interviews\//.test(clean)) {
        a.setAttribute('href', '#/interviews'); continue;
      }
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener');
    }
    var imgs = content.querySelectorAll('img[src]');
    for (var j = 0; j < imgs.length; j++) {
      var src = imgs[j].getAttribute('src');
      if (src && !/^(https?:|\/|data:)/.test(src)) {
        imgs[j].setAttribute('src', '/zh/content/' + src.replace(/^\.\//, ''));
      }
    }
  }

  function fetchText(path) {
    return fetch('/zh/content/' + path).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' · ' + path);
      return r.text();
    });
  }

  function showError(err) {
    content.innerHTML = '<p class="zh-error">加载失败：' + esc(err && err.message ? err.message : err) +
      '。请确认本地站点已从仓库根目录启动（<code>python -m http.server 8000 --directory site</code>），或点击下方链接回首页。</p>' +
      '<p><a href="/">返回英文首页</a></p>';
  }

  function loadReadme() {
    content.innerHTML = '<p class="zh-loading">正在加载课程说明…</p>';
    fetchText('README.md').then(function (md) {
      content.innerHTML = banner('完整中文翻译 · 163 节课 / 16 阶段 / 面试题库', '/') + renderMarkdown(md);
      fixLinks(); highlight(); window.scrollTo(0, 0);
    }).catch(showError);
  }

  function loadPhases() {
    var h = '<h1>课程目录</h1><p>共 ' + phases.length + ' 个阶段、' +
      phases.reduce(function (n, p) { return n + (p.lessons || []).length; }, 0) + ' 节课。点击任意课程阅读中文文档。</p>';
    phases.forEach(function (p) {
      h += '<h2>' + esc(p.name) + '</h2><p>' + esc(p.desc || '') + '</p><ol>';
      p.lessons.forEach(function (l) {
        h += '<li><a href="#/lesson/' + encodeURIComponent(l.path) + '">' + esc(l.title) + '</a>' +
          ' <span class="zh-num">' + esc(l.num) + ' · ' + (l.minutes || 0) + ' 分钟</span></li>';
      });
      h += '</ol>';
    });
    content.innerHTML = h;
    window.scrollTo(0, 0);
  }

  function loadPhase(id) {
    var p = phases.filter(function (x) { return x.id === id; })[0];
    if (!p) { showError(new Error('未找到阶段 ' + id)); return; }
    var h = '<h1>' + esc(p.name) + '</h1><p>' + esc(p.desc || '') + '</p><ol>';
    p.lessons.forEach(function (l) {
      h += '<li><a href="#/lesson/' + encodeURIComponent(l.path) + '">' + esc(l.title) + '</a>' +
        ' <span class="zh-num">' + esc(l.num) + ' · ' + (l.minutes || 0) + ' 分钟</span></li>';
    });
    h += '</ol>';
    content.innerHTML = h;
    window.scrollTo(0, 0);
  }

  function loadLesson(path) {
    var lesson = null, phase = null;
    phases.forEach(function (p) {
      p.lessons.forEach(function (l) { if (l.path === path) { lesson = l; phase = p; } });
    });
    var enUrl = '/' + path.replace(/^phases\//, 'lessons/') + '/';
    content.innerHTML = '<p class="zh-loading">正在加载课程：' + esc(path) + '…</p>';
    fetchText(path + '/docs/zh.md').then(function (md) {
      var head = banner('中文版 · ' + (lesson ? lesson.num + ' ' + lesson.title : path), enUrl);
      content.innerHTML = head + renderMarkdown(md);
      fixLinks(); highlight(); window.scrollTo(0, 0);
    }).catch(showError);
  }

  function loadInterviews() {
    var h = '<h1>面试题库</h1><p>中文翻译的面试题，按主题分类。共 ' + (cards.length || 66) + ' 题。</p><ul>';
    (cards.length ? cards : [
      { id: 'llm-foundations', name: 'LLM 基础' },
      { id: 'tool-use', name: '工具使用' },
      { id: 'agent-loop', name: '智能体循环' },
      { id: 'memory-rag', name: '记忆与 RAG' },
      { id: 'planning-multi-agent', name: '规划与多智能体' },
      { id: 'mcp-frameworks', name: 'MCP 与框架' },
      { id: 'coding-agents', name: '编码智能体' },
      { id: 'evals-observability', name: '评测与可观测性' },
      { id: 'safety-security', name: '安全' },
      { id: 'production', name: '生产环境' },
      { id: 'agent-ux', name: '智能体体验' }
    ]).forEach(function (c) {
      h += '<li><a href="#/interview/' + encodeURIComponent(c.id) + '">' + esc(c.name) + '</a></li>';
    });
    h += '</ul>';
    content.innerHTML = h;
    window.scrollTo(0, 0);
  }

  function loadInterviewSet(id) {
    fetchText('interviews/README.md').then(function (md) {
      var all = renderMarkdown(md);
      content.innerHTML = banner('面试题库 · ' + esc(id), '/interviews/') + all;
      fixLinks(); highlight(); window.scrollTo(0, 0);
    }).catch(showError);
  }

  function route() {
    var hash = location.hash || '#/readme';
    setActive(hash);
    if (hash === '#/readme' || hash === '#') { loadReadme(); return; }
    if (hash === '#/phases') { loadPhases(); return; }
    if (hash === '#/interviews') { loadInterviews(); return; }
    var m;
    if ((m = hash.match(/^#\/lesson\/(.+)$/))) { loadLesson(decodeURIComponent(m[1])); return; }
    if ((m = hash.match(/^#\/phase\/(.+)$/))) { loadPhase(decodeURIComponent(m[1])); return; }
    if ((m = hash.match(/^#\/interview\/(.+)$/))) { loadInterviewSet(decodeURIComponent(m[1])); return; }
    loadReadme();
  }

  /* 面试主题卡片，用于目录计数 */
  fetch('/zh/content/interviews/cards.json').then(function (r) { return r.json(); })
    .then(function (d) { cards = d || []; }).catch(function () {});

  fetch('/zh/content/zh-meta.json').then(function (r) { return r.json(); })
    .then(function (d) { meta = d || meta; localize(); })
    .catch(function () {})
    .then(function () {
      buildSidebar();
      window.addEventListener('hashchange', route);
      route();
    });
})();
