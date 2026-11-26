import {requireChatGPTUser} from '../chatgpt-auth';
import {PAGES_ORIGIN, BRIDGE_PATH} from '../../lib/github-pages-bridge';
import {ResearchBridge} from './research-bridge';

export default async function GitHubConnect() {
  await requireChatGPTUser(BRIDGE_PATH);
  const origins = [PAGES_ORIGIN];
  if (process.env.NODE_ENV === 'development') origins.push('http://127.0.0.1:4179');
  return <ResearchBridge origins={origins}/>;
}
