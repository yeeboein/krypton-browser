'use strict';
// What the common trackers are, for the "More info" page. The harm level is Krypton's own rating:
//   High   records what you do on a page, builds profiles of you to trade, or is listed as malware
//   Medium follows you from site to site, mostly for advertising
//   Low    counts visits, shows ads or runs tools without (as far as known) following you widely
const G = {};   // domain -> [company, what it does, level]
const add = (level, company, what, domains) => { for (const d of domains.split(' ')) G[d] = [company, what, level]; };

add('High', 'Session recording', 'Records your clicks, scrolling and mouse movement so a site can replay your visit.', 'hotjar.com hotjar.io fullstory.com mouseflow.com crazyegg.com clarity.ms logrocket.com lr-ingest.io smartlook.com inspectlet.com luckyorange.com sessioncam.com contentsquare.net quantummetric.com');
add('High', 'Data broker', 'Builds a profile of you from many sites and sells or shares it with advertisers.', 'bluekai.com krxd.net demdex.net agkn.com rlcdn.com tapad.com exelator.com eyeota.net liadm.com id5-sync.com crwdcntrl.net lotame.com acxiom.com liveramp.com adsymptotic.com zeotap.com');
add('High', 'Device fingerprinting', 'Identifies your device from its features, which works even after you clear cookies.', 'fingerprint.com fpjs.io fingerprintjs.com iovation.com threatmetrix.com');
add('Medium', 'Google advertising', 'Picks and measures ads, and follows you across the many sites that use it.', 'doubleclick.net googlesyndication.com googleadservices.com adservice.google.com 2mdn.net adtrafficquality.google');
add('Low', 'Google Analytics and Tag Manager', 'Counts visitors and what they do on a site. Tag Manager loads other scripts, including trackers.', 'google-analytics.com googletagmanager.com analytics.google.com googletagservices.com');
add('Medium', 'Meta (Facebook)', 'Tells Facebook which pages you visit, to target ads at you.', 'facebook.net connect.facebook.net pixel.facebook.com');
add('Medium', 'TikTok', 'Tells TikTok which pages you visit, to target ads at you.', 'analytics.tiktok.com analytics-sg.tiktok.com');
add('Medium', 'Social media ad pixel', 'Tells a social network which pages you visit, to target and measure ads.', 'ads-twitter.com ads-api.twitter.com px.ads.linkedin.com snap.licdn.com ct.pinterest.com sc-static.net tr.snapchat.com alb.reddit.com redditstatic.com');
add('Medium', 'Microsoft advertising', 'Measures ads and follows visitors for Microsoft Advertising.', 'bat.bing.com bat.bing.net');
add('Medium', 'Amazon advertising', 'Picks and measures ads across sites for Amazon.', 'amazon-adsystem.com');
add('Medium', 'Ad exchange', 'Auctions the ad space on a page in real time, sharing details about your visit with bidders.', 'adnxs.com adsrvr.org rubiconproject.com pubmatic.com openx.net casalemedia.com indexww.com bidswitch.net smartadserver.com 3lift.com sharethrough.com yieldmo.com teads.tv contextweb.com sitescout.com adform.net mathtag.com turn.com media.net advertising.com serving-sys.com criteo.com criteo.net smaato.net inmobi.com applovin.com unityads.unity3d.com everesttech.net');
add('Medium', 'Recommended-content ads', 'Shows the "you may also like" adverts and follows what you click.', 'taboola.com outbrain.com mgid.com revcontent.com');
add('Medium', 'Audience measurement', 'Measures who visits which sites, across many sites.', 'scorecardresearch.com quantserve.com quantcount.com imrworldwide.com comscore.com');
add('Low', 'Ad checking', 'Checks that adverts were really seen and were not next to unsuitable content.', 'moatads.com adsafeprotected.com doubleverify.com');
add('Low', 'Product analytics', 'Records which buttons and features visitors use, for the site owner.', 'mixpanel.com amplitude.com segment.com segment.io heapanalytics.com omtrdc.net matomo.cloud plausible.io statcounter.com chartbeat.com chartbeat.net newrelic.com nr-data.net optimizely.com');
add('Low', 'Error reporting', 'Sends crash and speed reports to the site owner.', 'sentry.io bugsnag.com datadoghq-browser-agent.com');

const ORDER = { High: 0, Medium: 1, Low: 2 };
// for domains that are not in the table: judged only by which blocklist names them
const BY_LIST = {
  malware: ['Listed as malware', 'The URLhaus list says this address has been used to spread malicious software.', 'High'],
  easyprivacy: ['Tracker', 'Listed by EasyPrivacy as tracking or analytics. Krypton has no details about this company.', 'Medium'],
  easylist: ['Ad server', 'Listed by EasyList as serving adverts. Krypton has no details about this company.', 'Low'],
  peter: ['Ad or tracking server', "Listed by Peter Lowe's list. Krypton has no details about this company.", 'Medium'],
  ublock: ['Ad, tracker or nuisance', 'Listed by uBlock filters. Krypton has no details about this company.', 'Medium'],
  custom: ['Blocked by you', 'You added this domain to your own block list.', 'Low']
};
function describe(host, list) {
  let known = null;
  for (let h = String(host).toLowerCase(); h.includes('.'); h = h.slice(h.indexOf('.') + 1)) if (Object.hasOwn(G, h)) { known = G[h]; break; }
  const [company, what, level] = list === 'malware' ? BY_LIST.malware : known || BY_LIST[list] || ['Tracker or ad server', 'Krypton has no details about this one.', 'Medium'];
  return { host, company, what, level, rank: ORDER[level] };
}
module.exports = { describe };
