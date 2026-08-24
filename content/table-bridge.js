(() => {
  if (globalThis.__YUQUE_TABLE_BRIDGE_INSTALLED__) {
    return;
  }
  globalThis.__YUQUE_TABLE_BRIDGE_INSTALLED__ = true;

  const supportedMessages = new Set([
    'YUQUE_TABLE_INSPECT',
    'YUQUE_TABLE_CAPTURE',
    'YUQUE_FETCH_DOC',
    'YUQUE_FETCH_FILE'
  ]);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!supportedMessages.has(message?.type)) {
      return false;
    }

    void (async () => {
      try {
        const page = await import(chrome.runtime.getURL('lib/table-page.js'));
        let value;
        if (message.type === 'YUQUE_TABLE_INSPECT') {
          value = page.inspectStructuredPage();
        } else if (message.type === 'YUQUE_FETCH_DOC') {
          value = await page.fetchPageDocument({
            includeOrdinaryDoc: message.includeOrdinaryDoc === true
          });
        } else if (message.type === 'YUQUE_FETCH_FILE') {
          value = await page.fetchPageFile({ url: message.url });
        } else {
          value = await page.captureStructuredTable({
            onProgress(progressMessage) {
              void chrome.runtime
                .sendMessage({
                  type: 'YUQUE_TABLE_PROGRESS',
                  message: progressMessage
                })
                .catch(() => {});
            }
          });
        }
        sendResponse({ ok: true, value });
      } catch (error) {
        sendResponse({
          ok: false,
          error: {
            code: error?.code ?? 'TABLE_CAPTURE_FAILED',
            message: error instanceof Error ? error.message : String(error),
            details: error?.details ?? {}
          }
        });
      }
    })();

    return true;
  });
})();
