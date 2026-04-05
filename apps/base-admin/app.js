const statusText = document.getElementById('status-text');
const refreshBtn = document.getElementById('refresh-btn');

function updateStatus() {
  const now = new Date().toLocaleString('pt-BR');
  statusText.textContent = `Painel base pronto. Última atualização: ${now}`;
}

refreshBtn?.addEventListener('click', updateStatus);
updateStatus();

