import { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ServerContext } from '@/remote/ServerConnection';
import { buttonClass, PageHeader, Section } from '../kit';

export function AboutPage() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const session = useContext(ServerContext);
  const [version, setVersion] = useState('…');
  useEffect(() => {
    void window.opc?.app.getInfo().then(info => setVersion(info.version)).catch(() => setVersion('—'));
  }, []);
  return (
    <>
      <PageHeader crumbs={[en ? 'Settings' : '设置']} title={en ? 'About' : '关于'} />
      <Section title="Buddy Remote" description={(en ? 'Client version ' : '客户端版本 ') + version}>
        <div className="space-y-3 p-4 text-sm text-ink-secondary">
          <p className="break-all">{session?.connection.host?.hostName} · {session?.connection.activeEndpoint?.httpBaseUrl}</p>
          <p>{en ? 'The server stores conversations and runs scheduled tasks even when this computer is off.' : '聊天记录保存在服务器上。电脑关机后，服务器仍会运行定时任务。'}</p>
          <Link className={buttonClass.secondary} to="/settings?page=remote">{en ? 'Server connection' : '服务器连接'}</Link>
        </div>
      </Section>
    </>
  );
}
