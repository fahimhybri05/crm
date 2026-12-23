import { markImage } from './app-icon/mark';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

/** The home-screen icon on iPhone and iPad, which ignore the web app manifest's icons. */
export default function AppleIcon() {
  return markImage(180, 0, false);
}
