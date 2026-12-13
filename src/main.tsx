import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { OverlayView } from './components/OverlayView';
import { MusicHud } from './components/MusicHud';
import { LyricsHud } from './components/LyricsHud';
import './index.css';
import { installTauriBridge } from './tauriBridge';

installTauriBridge();

const params = new URLSearchParams(window.location.search);
const isOverlay = params.get('overlay') === '1';
const isMusicHud = params.get('musichud') === '1';
const isLyricsHud = params.get('lyricshud') === '1';

if (isMusicHud || isLyricsHud) {
  document.documentElement.setAttribute('data-hud', 'transparent');
  document.documentElement.classList.remove('dark');
  document.body.classList.remove('bg-[#0c1322]');
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isLyricsHud ? <LyricsHud /> : isMusicHud ? <MusicHud /> : isOverlay ? <OverlayView /> : <App />}
  </React.StrictMode>
);
