import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { authorize, snapshot } from '@/lib/admin';
import { Dashboard } from '@/components/dashboard';

export default async function Page() {
  const requestHeaders = await headers();
  let session;
  try {
    session = authorize(requestHeaders);
  } catch {
    forbidden();
  }
  return <Dashboard initial={snapshot(session)} />;
}
