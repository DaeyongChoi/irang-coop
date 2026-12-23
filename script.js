document.addEventListener('DOMContentLoaded', function() {
  // 1. Sticky Header & Back to Top
  var header = document.getElementById('siteHeader');
  var btnTop = document.getElementById('btnTop');

  window.addEventListener('scroll', function() {
    if (window.scrollY > 40) {
      header.classList.add('scrolled');
    } else {
      header.classList.remove('scrolled');
    }

    if (window.scrollY > 350) {
      btnTop.classList.add('show');
    } else {
      btnTop.classList.remove('show');
    }
  });

  if (btnTop) {
    btnTop.addEventListener('click', function() {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  // 2. Mobile Drawer Navigation
  var menuToggle = document.getElementById('menuToggle');
  var closeDrawer = document.getElementById('closeDrawer');
  var mobileDrawer = document.getElementById('mobileDrawer');
  var drawerOverlay = document.getElementById('drawerOverlay');
  var drawerLinks = document.querySelectorAll('.drawer-link');

  function openDrawer() {
    mobileDrawer.classList.add('open');
    drawerOverlay.classList.add('active');
    document.body.style.overflow = 'hidden';
  }

  function closeDrawerMenu() {
    mobileDrawer.classList.remove('open');
    drawerOverlay.classList.remove('active');
    document.body.style.overflow = '';
  }

  if (menuToggle) menuToggle.addEventListener('click', openDrawer);
  if (closeDrawer) closeDrawer.addEventListener('click', closeDrawerMenu);
  if (drawerOverlay) drawerOverlay.addEventListener('click', closeDrawerMenu);

  drawerLinks.forEach(function(link) {
    link.addEventListener('click', closeDrawerMenu);
  });
});

// 3. Online Inquiry Submit Handler
//    신청서 → Apps Script 웹 앱(.../exec) POST
//    → 구글 시트 "이랑협동조합_교육문의_접수현황"에 1행 추가 + cdaeyong@gmail.com 알림 메일
//    ※ 아래 주소는 "이랑협동조합_교육문의_접수" Apps Script 웹 앱의 배포 URL(.../exec)입니다.
var INQUIRY_ENDPOINT = 'https://script.google.com/macros/s/AKfycbxzVKbaPTI9lo3Bj5DNi_8a8NK93HQRlCzdasq_sKBoBrKByUHozoA3fdT_N3Q1cZK2/exec';
var INQUIRY_TIMEOUT_MS = 20000;

function inquirySetStatus(kind, message, withContact) {
  var box = document.getElementById('inqStatus');
  if (!box) return;
  box.textContent = message || '';
  box.className = 'form-status' + (kind === 'error' ? ' is-error' : (kind === 'ok' ? ' is-ok' : ''));
  if (withContact) {
    box.appendChild(document.createTextNode(' 대표 직통 '));
    var tel = document.createElement('a');
    tel.href = 'tel:010-7556-0189';
    tel.textContent = '010-7556-0189';
    box.appendChild(tel);
    box.appendChild(document.createTextNode(', 이메일 '));
    var mail = document.createElement('a');
    mail.href = 'mailto:cdaeyong@gmail.com';
    mail.textContent = 'cdaeyong@gmail.com';
    box.appendChild(mail);
    box.appendChild(document.createTextNode(' 으로 문의 내용을 보내 주세요.'));
  }
  box.hidden = !message;
}

function inquiryShowToast(name, categoryLabel) {
  var toastBox = document.getElementById('toastBox');
  var toastMsg = document.getElementById('toastMsg');
  if (!toastBox || !toastMsg) return;
  var shortCat = categoryLabel.length > 18 ? categoryLabel.substring(0, 18) + '…' : categoryLabel;
  toastMsg.textContent = name + ' 님의 [' + shortCat + '] 문의가 정상 접수되었습니다. 최대용 대표가 확인 후 연락드리겠습니다!';
  toastBox.classList.add('show');
  clearTimeout(inquiryShowToast._timer);
  inquiryShowToast._timer = setTimeout(function() {
    toastBox.classList.remove('show');
  }, 6000);
}

function handleInquirySubmit() {
  var form = document.getElementById('inquiryForm');
  var btn = document.getElementById('inqSubmitBtn');
  if (!form || !btn || btn.disabled) return;

  var nameEl = document.getElementById('inqName');
  var phoneEl = document.getElementById('inqPhone');
  var emailEl = document.getElementById('inqEmail');
  var msgEl = document.getElementById('inqMessage');
  var catEl = document.getElementById('inqCategory');
  var hpEl = document.getElementById('inqWebsite');

  var name = nameEl ? nameEl.value.trim() : '';
  var phone = phoneEl ? phoneEl.value.trim() : '';
  var email = emailEl ? emailEl.value.trim() : '';
  var message = msgEl ? msgEl.value.trim() : '';
  var categoryLabel = (catEl && catEl.options[catEl.selectedIndex]) ? catEl.options[catEl.selectedIndex].text : '';
  var categoryCode = catEl ? catEl.value : '';

  if (!name || !phone) {
    alert('성함과 연락처를 입력해 주세요.');
    return;
  }
  if (!message) {
    alert('상세 문의 내용을 입력해 주세요.');
    return;
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    alert('이메일 주소 형식을 확인해 주세요.');
    return;
  }
  if (!INQUIRY_ENDPOINT) {
    inquirySetStatus('error', '온라인 접수 연결이 준비되지 않았습니다.', true);
    return;
  }

  var payload = {
    categoryCode: categoryCode,
    categoryLabel: categoryLabel,
    name: name,
    phone: phone,
    email: email,
    message: message,
    website: hpEl ? hpEl.value : '',
    page: window.location.href,
    submittedAt: new Date().toISOString()
  };

  var originalLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = '전송 중... 잠시만 기다려 주세요';
  inquirySetStatus('', '', false);

  var controller = (typeof AbortController === 'function') ? new AbortController() : null;
  var timeoutId = setTimeout(function() {
    if (controller) controller.abort();
  }, INQUIRY_TIMEOUT_MS);

  var url = INQUIRY_ENDPOINT + (INQUIRY_ENDPOINT.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now();
  var opts = {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  };
  if (controller) opts.signal = controller.signal;

  fetch(url, opts).then(function(res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.text();
  }).then(function(txt) {
    var data = null;
    try { data = JSON.parse(txt); } catch (e) {}
    if (!data || !data.ok) throw new Error((data && data.error) || '접수 응답을 확인하지 못했습니다.');
    form.reset();
    inquirySetStatus('ok', '문의가 정상 접수되었습니다. 확인 후 최대용 대표가 연락드리겠습니다.', false);
    inquiryShowToast(name, categoryLabel);
  }).catch(function(err) {
    var isTimeout = err && (err.name === 'AbortError' || /timeout|aborted/i.test(String(err.message || '')));
    inquirySetStatus('error', isTimeout ? '응답이 늦어져 전송을 확인하지 못했습니다. 잠시 후 다시 시도해 주시거나,' : '전송 중 문제가 발생했습니다. 잠시 후 다시 시도해 주시거나,', true);
  }).then(function() {
    clearTimeout(timeoutId);
    btn.disabled = false;
    btn.textContent = originalLabel;
  });
}
