import './globals.css';

export const metadata = {
  title: 'Wake County Home Sales Explorer',
  description: 'Recorded one-family home sales in Wake County, NC: filter by city, sale year and price, or ask a question.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
