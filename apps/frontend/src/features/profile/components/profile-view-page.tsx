import { UserProfile } from '@clerk/nextjs';

export default function ProfileViewPage() {
  return (
    <div className='mb-[var(--assistant-air,0px)] flex w-full flex-col p-4'>
      <UserProfile />
    </div>
  );
}
