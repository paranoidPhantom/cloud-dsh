import { ThemeProvider } from 'next-themes';
import './globals.css';

export const metadata = { title: 'Cloud DSH · Admin' };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <body>
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem storageKey="cloud-dsh-admin-theme">
        {children}
      </ThemeProvider>
    </body>
  </html>;
}
