import { redirect } from 'next/navigation';

/** The earlier "ARP Shared Hub" page is now Operations. */
export default function EcosystemPage() {
  redirect('/business/operations');
}
