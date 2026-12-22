import type { PluginListenerHandle } from "@capacitor/core";
import { SpotifyRemote, configureSpotifyRemote, type ConnectionEvent, type RemotePlayerState, type RemoteContentSection } from "./spotifyRemote";

// Spotify's home also carries podcasts, audiobooks, DJ and Wrapped; MNTV
// only shows music rows.
const NON_MUSIC = /\b(DJ|Wrapped|audiobooks?|podcasts?|episodes?|shows?)\b|listeners of|iDJ/i;
const musicOnly = (section: RemoteContentSection): RemoteContentSection => ({
  ...section,
  items: section.items.filter((i) => !/^spotify:(show|episode|audiobook|chapter):/.test(i.uri)),
});

interface Listener {
  state: (state: RemotePlayerState) => void;
  connection: (status: ConnectionEvent["status"]) => void;
  installed?: (installed: boolean) => void;
  sections?: (rows: RemoteContentSection[]) => void;
}

/** Listen before configuring. Neither a late snapshot nor a stale connection
 * should restore a retired track in Home, Listen or the mini player. */
export function watchSpotifyRemote(listener: Listener) {
  const handles: PluginListenerHandle[] = [];
  let active = true;
  let revision = 0;
  let received = false;
  function connected() {
    listener.connection("connected");
    if (!listener.sections) return;
    const request = revision;
    SpotifyRemote.getRecommended().then(({ sections }) => {
      if (!active || request !== revision) return;
      listener.sections?.(sections.map(musicOnly).filter(x => x.items.length && !NON_MUSIC.test(x.title)));
    }).catch(() => {});
  }
  function stop() {
    active = false;
    handles.splice(0).forEach(h => { void h.remove(); });
  }
  async function start() {
    const state = await SpotifyRemote.addListener("playerState", value => {
      if (!active) return;
      received = true;
      listener.state(value);
    });
    if (!active) return state.remove();
    handles.push(state);
    const connection = await SpotifyRemote.addListener("connection", ({ status }) => {
      if (!active) return;
      revision++;
      if (status === "connected") connected();
      else listener.connection(status);
    });
    if (!active) return connection.remove();
    handles.push(connection);
    await configureSpotifyRemote();
    if (!active) return;
    const before = revision;
    const snapshot = await SpotifyRemote.getState();
    if (!active) return;
    listener.installed?.(snapshot.installed);
    if (before !== revision || !snapshot.connected) return;
    if (!revision) connected();
    if (!received && snapshot.state) listener.state(snapshot.state);
  }
  const ready = start().catch(error => { stop(); throw error; });
  return { ready, stop };
}
