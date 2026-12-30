'use strict';

(function () {
  let expenseOrganizeTimer = null;
  let uncertainExpense = '';
  window.__cgExpenseSaveLock = window.__cgExpenseSaveLock || false;

  function setButtonState(button, state, label) {
    if (!button) return;
    button.classList.remove('saving', 'saved', 'save-error');
    if (state) button.classList.add(state);
    if (label) button.textContent = label;
  }

  function element(id) {
    return document.getElementById(id);
  }

  function bindCapture(id, handler) {
    const target = element(id);
    if (!target || target.dataset.fastSaveBound === '1') return;
    target.dataset.fastSaveBound = '1';
    target.addEventListener('click', handler, true);
  }

  function stopOriginal(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function backgroundRefresh(viewId) {
    setTimeout(function () {
      try {
        if (typeof showView === 'function') {
          Promise.resolve(showView(viewId)).catch(console.error);
        }
      } catch (error) {
        console.error(error);
      }
    }, 0);
  }

  function scheduleExpenseOrganization() {
    clearTimeout(expenseOrganizeTimer);
    expenseOrganizeTimer = setTimeout(function () {
      if (!state || !state.token || typeof call !== 'function') return;
      call('organizarDespesas', { token: state.token }, false).catch(function (error) {
        console.error('Falha ao organizar despesas em segundo plano:', error);
      });
    }, 8000);
  }

  function parseExpenseMoney(raw) {
    const text = String(raw || '').replace(/R\$/gi, '').replace(/\s/g, '');
    if (!text) return NaN;
    const comma = text.lastIndexOf(',');
    const dot = text.lastIndexOf('.');
    let normalized = text;
    if (comma >= 0 && (comma > dot)) normalized = text.replace(/\./g, '').replace(',', '.');
    else if (dot >= 0 && comma >= 0) normalized = text.replace(/,/g, '');
    else if (comma >= 0) normalized = text.replace(',', '.');
    const value = Number(normalized);
    return Number.isFinite(value) ? value : NaN;
  }

  function expenseFeedback() {
    let status = element('cgExpenseSaveFeedback');
    if (status) return status;
    const button = element('saveExpense');
    if (!button) return null;
    status = document.createElement('div');
    status.id = 'cgExpenseSaveFeedback';
    status.className = 'col-12';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.style.cssText = 'display:none;grid-column:1 / -1;box-sizing:border-box;width:100%;max-width:100%;min-width:0;margin:4px 0 0;padding:12px 16px;border-radius:12px;text-align:center;font-size:14px;font-weight:500;line-height:1.5;white-space:normal;overflow-wrap:break-word;';
    const parent = button.closest('.actions') || button.parentElement;
    parent.insertAdjacentElement('afterend', status);
    return status;
  }

  function setExpenseFeedback(message, kind) {
    const box = expenseFeedback();
    if (!box) return;
    box.textContent = message;
    box.style.display = 'block';
    box.style.color = kind === 'error' ? '#ffb6b6' : kind === 'success' ? '#abf2c6' : '#d8e5ff';
    box.style.background = kind === 'error' ? '#482128' : kind === 'success' ? '#123a2a' : '#172b49';
    box.style.border = '1px solid ' + (kind === 'error' ? '#ab5364' : kind === 'success' ? '#28865c' : '#496d9a');
  }

  async function saveExpenseFast(event) {
    stopOriginal(event);
    const button = element('saveExpense');
    if (!button || button.dataset.saving === '1' || window.__cgExpenseSaveLock) return;
    const value = parseExpenseMoney(element('expenseValue')?.value);
    const params = {
      token: state.token,
      data: element('expenseDate')?.value || '',
      descricao: element('expenseDescription')?.value || '',
      valorTotal: Number.isFinite(value) ? value.toFixed(2) : '',
      refCartao: element('expenseCard')?.value || '',
      nParcelas: element('expenseInstallments')?.value || '1',
      divididoSN: element('expenseDivided')?.value || 'false',
      modoData: element('expenseMode')?.value || 'mesmo_dia',
      recorrenteSN: element('expenseRecurring')?.value || 'false',
      intervaloMeses: element('expenseRecurrenceInterval')?.value || '1',
      repeticoes: element('expenseRecurrenceCount')?.value || '1',
      responsavel: element('expenseAccount')?.value || 'PESSOAL',
      adiarOrdenacaoFinal: 'true'
    };
    if (!params.data || !params.descricao.trim() || !Number.isFinite(value) || value <= 0 || !params.refCartao) {
      setExpenseFeedback('Preencha data, descrição, valor e cartão.', 'error');
      return;
    }
    if (params.recorrenteSN === 'true' && (!Number.isInteger(Number(params.intervaloMeses)) || Number(params.intervaloMeses) < 1 || !Number.isInteger(Number(params.repeticoes)) || Number(params.repeticoes) < 1)) {
      setExpenseFeedback('Confira o intervalo e a quantidade de repetições.', 'error');
      return;
    }
    const signature = JSON.stringify({...params,token:''});
    const storageKey='cg_pending_expense_v3';
    let pending;
    try {pending=JSON.parse(sessionStorage.getItem(storageKey)||'null');}catch(_){}
    if(pending && pending.signature!==signature){
      setExpenseFeedback('Existe uma gravação anterior em verificação. Confirme-a antes de iniciar outra.', 'pending');
      return;
    }
    const requestId=pending?.requestId || (crypto.randomUUID?crypto.randomUUID():Date.now()+'-'+Math.random().toString(36).slice(2)+'-'+Math.random().toString(36).slice(2));
    const clearButton=element('clearExpense');
    const wasPending = !!pending;
    const token = state.token;
    const getStatus=()=>call('expenseSaveStatus',{token,requestId},false);
    window.__cgExpenseSaveLock=true;button.dataset.saving='1';button.disabled=true;button.setAttribute('aria-busy','true');if(clearButton)clearButton.disabled=true;
    setButtonState(button,'saving','Gravando…');setExpenseFeedback('Aguardando resposta.','pending');
    try {
      // Persist before sending; an existing request is never submitted again.
      if(!pending){
        pending={signature,requestId};
        sessionStorage.setItem(storageKey,JSON.stringify(pending));
      }
      let confirmed = false, wake, lastError = '', timer = null;
      function finishReceipt(result, direct) {
        const success = result?.status === 'CONFIRMED' ||
          (direct && result?.ok === true && !result.status && Number(result.linhasGeradas) > 0);
        if (!success || confirmed) return;
        confirmed = true;
        if (wake) wake();
        // Keep accepting the original response even after foreground waiting ends.
        // A response belonging to a logged-out session must not clear another form.
        if (state.token !== token) return;
        let current;
        try { current = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch (_) {}
        if (current?.requestId !== requestId) return;
        sessionStorage.removeItem(storageKey);
        uncertainExpense = '';
        if(typeof clearExpense==='function')clearExpense();
        if(typeof resetExpenseExtras==='function')resetExpenseExtras();
        if(clearButton)clearButton.disabled=false;
        setExpenseFeedback('✓ Despesa gravada com sucesso (' + (result.linhasGeradas || 1) + ' lançamento(s)).','success');
        setButtonState(button,'saved','✓ Gravado');
      }
      function receive(result, direct) {
        finishReceipt(result, direct);
        if (!confirmed && result?.msg) lastError = result.msg;
        if (wake) wake();
      }
      function failed(error) {
        lastError = error?.message || 'Falha na comunicação.';
        if (wake) wake();
      }
      // A saved pending request is checked only. Never submit it again.
      if (!wasPending) call('saveDespesa',{...params,requestId},false).then(r=>receive(r,true),failed);
      let inFlight = null;
      const until = Date.now() + 600000;
      let nextCheck = Date.now() + (wasPending ? 0 : 10000);
      while (!confirmed && state.token === token && Date.now() < until) {
        if (!inFlight && Date.now() >= nextCheck) {
          nextCheck = Date.now() + 10000;
          inFlight = getStatus().then(r=>receive(r,false),failed).finally(()=>{inFlight=null;});
        }
        if (confirmed) break;
        await new Promise(resolve=>{
          wake=resolve;
          timer=setTimeout(resolve,1000);
        });
        clearTimeout(timer); wake=null;
      }
      if (!confirmed && state.token === token) {
        setExpenseFeedback(lastError ? 'Confirmação pendente: ' + lastError + ' Os dados foram preservados.' : 'Confirmação pendente. Os dados foram preservados.','pending');
        setButtonState(button,'','Verificar gravação');
      }
    }catch(error){
      setExpenseFeedback(pending?'Não foi possível confirmar agora. Use Verificar gravação para retomar.':String(error?.message||'Falha na comunicação.'), 'pending');
      setButtonState(button,'',pending?'Verificar gravação':'Gravar');
    }finally{
      delete button.dataset.saving;window.__cgExpenseSaveLock=false;button.removeAttribute('aria-busy');button.disabled=false;
      if(clearButton)clearButton.disabled=!!sessionStorage.getItem(storageKey);
    }
  }

  async function saveCalendarFast(event) {
    stopOriginal(event);
    const button = element('calendarEntrySave');
    const typeInput = element('calendarEntryType');
    const dateInput = element('calendarEntryDate');
    const type = String(typeInput?.value || '').replace(/\s+/g, ' ').trim();
    const date = dateInput?.value || '';
    if (!type || !date) return toast('Informe o tipo e a data.', 'error');

    const title = element('calendarEntryTitle');
    const rowMatch = String(title?.textContent || '').match(/linha\s+(\d+)/i);
    const editingRow = rowMatch ? Number(rowMatch[1]) : 0;
    const action = editingRow ? 'calendarUpdate' : 'calendarSave';
    const params = { token: state.token, tipo: type, data: date };
    if (editingRow) params.linha = editingRow;

    const originalText = button.textContent;
    let completed = false;
    button.disabled = true;
    button.textContent = editingRow ? 'Salvando...' : 'Gravando...';

    try {
      const result = await call(action, params, false);
      toast(result.msg || (editingRow ? 'Registro do Calendário atualizado.' : 'Registro do Calendário gravado.'));
      typeInput.value = '';
      dateInput.value = typeof localIso === 'function' ? localIso() : '';
      if (title) title.textContent = 'Novo registro';
      button.textContent = 'Gravar';
      const clearButton = element('calendarEntryClear');
      if (clearButton) clearButton.textContent = 'Limpar';
      completed = true;
      backgroundRefresh('viewCalendar');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
      button.textContent = completed ? 'Gravar' : originalText;
    }
  }

  async function saveJuniorFast(event) {
    stopOriginal(event);
    const button = element('juniorSave');
    const rawValue = String(element('juniorValue')?.value || '').replace(/R\$/gi, '').replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
    const value = Number(rawValue);
    const params = {
      token: state.token,
      data: element('juniorDate')?.value || '',
      tipo: element('juniorType')?.value || '',
      descricao: element('juniorDescription')?.value || '',
      valor: Number.isFinite(value) ? value.toFixed(2) : ''
    };
    if (!params.data || !params.descricao.trim() || !Number.isFinite(value) || value <= 0) return toast('Preencha data, descrição e valor.', 'error');

    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Gravando...';
    try {
      const result = await call('juniorSave', params, false);
      element('juniorDate').value = typeof localIso === 'function' ? localIso() : '';
      element('juniorType').value = 'RECEBIDO';
      element('juniorDescription').value = '';
      element('juniorValue').value = '';
      toast(result.msg || 'Movimento registrado.');
      backgroundRefresh('viewJunior');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  async function saveIncomeFast(event) {
    stopOriginal(event);
    const button = element('saveIncome');
    const params = {
      token: state.token,
      data: element('incomeDate')?.value || '',
      salario: element('incomeSalary')?.value || '',
      outros: element('incomeOthers')?.value || '',
      aluguel: element('incomeRent')?.value || '',
      restituicao: element('incomeRefund')?.value || '',
      rendAplic: element('incomeReturn')?.value || ''
    };
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Gravando...';
    try {
      const result = await call('invrecSave', params, false);
      toast(result.msg || 'Registro gravado.');
      ['incomeSalary', 'incomeOthers', 'incomeRent', 'incomeRefund', 'incomeReturn'].forEach(function (id) {
        const input = element(id);
        if (input) input.value = '';
      });
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  async function registerBusUseFast(event) {
    stopOriginal(event);
    const button = element('registerUse');
    const input = element('busQuantity');
    const raw = String(input?.value || '').trim();
    if (!/^\d+$/.test(raw)) return toast('Informe uma quantidade inteira igual ou maior que zero.', 'error');
    const quantity = Number(raw);
    if (quantity < 0 || quantity > 999) return toast('A quantidade deve estar entre 0 e 999.', 'error');

    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Registrando...';
    try {
      const result = await call('buUse', { token: state.token, qtd: quantity }, false);
      input.value = '1';
      toast(result.msg || 'Passagens registradas.');
      backgroundRefresh('viewBus');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  async function registerBusRechargeFast(event) {
    stopOriginal(event);
    const button = element('registerRecharge');
    const input = element('busRecharge');
    const value = Number(String(input?.value || '').replace(/\./g, '').replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) return toast('Informe um valor de recarga válido.', 'error');

    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = 'Registrando...';
    try {
      const result = await call('buRecharge', { token: state.token, valor: value }, false);
      input.value = '';
      toast(result.msg || 'Recarga registrada.');
      backgroundRefresh('viewBus');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
      button.textContent = originalText;
    }
  }

  function install() {
    // Capturar no documento ANTES dos módulos antigos: o manipulador
    // de expense-ptbr.js interceptava o clique antes de chegar ao botão.
    if (!window.__cgExpenseFeedbackCapture) {
      window.__cgExpenseFeedbackCapture = true;
      document.addEventListener('click', function (event) {
        if (event.target.closest('#saveExpense')) saveExpenseFast(event);
      }, true);
    }
    const clear = element('clearExpense');
    if (clear && clear.dataset.uncertainResetBound !== '1') {
      clear.dataset.uncertainResetBound = '1';
      clear.addEventListener('click', function () { uncertainExpense = ''; });
    }
    bindCapture('calendarEntrySave', saveCalendarFast);
    bindCapture('juniorSave', saveJuniorFast);
    bindCapture('saveIncome', saveIncomeFast);
    bindCapture('registerUse', registerBusUseFast);
    bindCapture('registerRecharge', registerBusRechargeFast);
  }

  install();
  const observer = new MutationObserver(install);
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();


