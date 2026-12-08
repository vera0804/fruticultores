const cron = require('node-cron');
const { retryDueDocuments } = require('../services/fe-pipeline.service');

let scheduledTask = null;

function startFeRetryCron() {
  if (process.env.FE_RETRY_CRON === '0') {
    console.log('[fe] reintentos desactivados');
    return null;
  }
  scheduledTask = cron.schedule('*/2 * * * *', async () => {
    try {
      await retryDueDocuments();
    } catch (error) {
      console.error('[fe] reintento', error.message);
    }
  }, { timezone: 'America/Costa_Rica' });
  return scheduledTask;
}

module.exports = { startFeRetryCron };
