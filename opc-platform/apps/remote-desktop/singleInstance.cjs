/** 确保只有一个实例：桌面图标与系统通知的二次激活都转交首实例聚焦已有窗口。 */
function acquirePrimaryInstance({ app, skip = false, onSecondInstance }) {
  if (skip) return true;
  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return false;
  }
  app.on('second-instance', () => onSecondInstance());
  return true;
}

module.exports = { acquirePrimaryInstance };
