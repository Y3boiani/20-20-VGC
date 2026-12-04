import { redirect } from 'next/navigation';

/** Checking a team now lives in the team builder (paste a team there, then check it). */
export default function TeamPage() {
  redirect('/builder');
}
