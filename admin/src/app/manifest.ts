import type { MetadataRoute } from 'next';

/** Makes the phone app (/m) installable on a home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/m',
    name: 'Sales CRM',
    short_name: 'Sales CRM',
    description: 'Your installs, orders and pay.',
    start_url: '/m',
    scope: '/m',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#e5ecf6',
    theme_color: '#e5ecf6',
    icons: [
      { src: '/app-icon/192', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/app-icon/512', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/app-icon/maskable', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
