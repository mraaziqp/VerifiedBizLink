import { BusinessContactCard } from '@/components/business/business-contact-card';
import { EnquiryCard } from '@/components/ops/enquiry-card';
import { getBusinessProfile } from '@/db/queries/business';
import { BusinessProfileClient } from './business-profile-client';

/**
 * Public business profile. A thin server wrapper so the contact details can
 * be rendered on the server (BusinessContactCard + getBusinessProfile) and
 * handed to the interactive client page, with the enquiry / book-online card
 * (shown only when the business takes them) under it.
 */
export default async function BusinessProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // The route accepts a business id or its owner's user id; operations are keyed by the business.
  const businessId = (await getBusinessProfile(id))?.id ?? null;
  return (
    <BusinessProfileClient
      contactCard={
        <div className="space-y-4">
          <BusinessContactCard businessId={id} />
          {businessId ? <EnquiryCard businessId={String(businessId)} /> : null}
        </div>
      }
    />
  );
}
