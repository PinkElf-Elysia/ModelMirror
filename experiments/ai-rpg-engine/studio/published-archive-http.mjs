import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {REVIEWED_PLUGIN_IDS, SPEECH_ID, VOICE_LIBRARY_ID} from '../plugins/catalog.mjs';
import {managedHttp} from './managed/host.mjs';
import {archivePluginHttp} from './archive-plugin-http.mjs';
import {attachSessionLifecycle} from './session-lifecycle.mjs';
import {transcriptHttp} from './transcript.mjs';
import {loadPublishedArchiveLibrary} from './published-archive-library.mjs';

const installable = new Set([...REVIEWED_PLUGIN_IDS, SPEECH_ID, VOICE_LIBRARY_ID]);
const escapeHtml = text => text.replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));

export async function openPublishedArchiveHttp({catalogDirectory, publishedCatalog, directory, cardDist, openArchive, control, autoSummaryV2, features, illustrations, speechHandler, voiceHandler}) {
  const library = await loadPublishedArchiveLibrary(catalogDirectory,publishedCatalog);
  const opened = new Map();
  const managedOffline = !control && process.env.RPG_HALL_MANAGED_OFFLINE === '1';
  const settings = control && {...control, publishedDispatchDirectory: join(directory, 'published-archive', 'dispatches')};
  function host(record) {
    if (!opened.has(record.workId)) {
      const pending = (async () => {
        const card = await library.card(record);
        const {createPublishedArchiveHost} = await import('./published-archive-host.mjs');
        const channel = settings?.managedTrial?.channel ?? null;
        const dialogue = settings?.managedTrial?.dialogue===true;
        const boundary = settings?.managedTrial?.boundary===true;
        const engine = settings?.managedTrial?.engine===true;
        const agreement = settings?.managedTrial?.agreement===true;
        const participant = settings?.managedTrial?.participant===true;
        const evolution = settings?.managedTrial?.evolution===true;
        const disclosure = settings?.managedTrial?.disclosure===true;
        const managed = managedOffline || channel ?
          (await import('./managed/adapter.mjs')).managedAdapter(card, record.item.configSha256, channel, dialogue,
            settings?.managedTrial?.authorizeSpeech,boundary,disclosure,evolution,participant,settings?.managedTrial?.reviewHoldout===true,
            agreement?record.item.id:null,engine) : null;
        // The isolated simulation hall still opens non-participating cards in
        // their normal offline mode. A controlled request must never fall back.
        const selected = channel==='simulation' && !managed ? null : settings;
        const voiceStore = engine ? 'managed-engine' : agreement ? 'managed-consent' : participant ? 'managed-participant' : evolution ? 'managed-evolution' : disclosure ? 'managed-disclosure' : boundary ? 'managed-boundary' : channel==='controlled' ? 'managed-dialogue-controlled' : 'managed-dialogue';
        if ((engine || agreement) && !managed) {
          const prior = join(directory, 'published-archive', record.workId, record.versionId, voiceStore);
          const installed = await lstat(prior).catch(error => {
            if (error.code !== 'ENOENT') throw error;
          });
          if (installed) throw Error(engine?'ENGINE_PACK_MISSING':'CONSENT_PACK_MISSING');
        }
        const location = join(directory, 'published-archive', record.workId, record.versionId,
          managed?.voices ? voiceStore : managed?.channel ? 'managed-'+managed.channel : selected ? 'real' : 'offline');
        return openArchive(location, path => createPublishedArchiveHost(path, selected, {card, autoSummaryV2, pluginFeatures: features, managed}));
      })().catch(error => { opened.delete(record.workId); throw error; });
      opened.set(record.workId, pending);
    }
    return opened.get(record.workId);
  }
  return {
    match: library.match,
    async close() { await Promise.allSettled([...opened.values()].map(p => p.then(h => h.close()))); },
    async handle({record, route}, {req, res, send, data, transfer}) {
      if (req.method === 'GET' && !route) {
        const title = escapeHtml(record.name);
        const html = (await readFile(join(cardDist, 'index.html'), 'utf8'))
          .replace(/(src|href)="\.\/assets\//g, '$1="/rpg-app/earth/assets/')
          .replace(/<html\b/i, () => '<html data-hall-title="' + title + '"')
          .replace(/<title>[^<]*<\/title>/, () => '<title>' + title + '</title>');
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'self'; img-src 'self' data:; media-src 'self' blob:; object-src 'none'; frame-ancestors 'self'");
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
        return res.end(html);
      }
      const card = await host(record);
      const query = new URL(req.url, 'http://rpg').searchParams;
      attachSessionLifecycle(card.store);
      if (await managedHttp({route,method:req.method,host:card,data,query,send})) return;
      if (transfer && features.transcript) {
        return transcriptHttp({req, res, send, match:[record.cardId, ...transfer.slice(1)], ...card});
      }
      const media = route.match(/^api\/sessions\/([a-zA-Z0-9-]{1,80})\/(speech|voice-library)\/([a-zA-Z0-9-]+)$/);
      if (media && features.speech) {
        const [, id, kind, action] = media;
        return (kind === 'speech' ? speechHandler : voiceHandler)({card:record.cardId, id, action, method:req.method, data, query, ...card, res, send});
      }
      if (route === 'api/plugins' && req.method === 'GET') return send(200, await card.plugins.catalog());
      const install = route.match(/^api\/plugins\/(rpg\.[a-z-]+)\/(install|uninstall|upgrade)$/);
      if (install && req.method === 'POST' && installable.has(install[1]) && data?.pluginId === install[1]) {
        return send(200, await card.plugins.change(install[2], data));
      }
      // Trial pins cover completed story replies and action tools only. Never
      // poll a third gateway route with an unscoped service credential.
      const progressControl=settings?.managedTrial?null:settings;
      if (await archivePluginHttp({route, req, res, data, send, cardId:record.cardId, host:card, control:progressControl, features, illustrations})) return;
      return card.handle({route, method:req.method, data, plugins:card.plugins, send, query});
    },
  };
}
