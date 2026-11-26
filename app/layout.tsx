import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {title:'Outreach Desk — Find your next collaboration',description:'Find publisher contacts and prepare thoughtful partnership proposals in Outlook.'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
