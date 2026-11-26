import assert from 'node:assert/strict';
import {extractContacts,contactLinks,siteDomainMatches} from './lib/contact-discovery.ts';
const get=html=>extractContacts(html,'https://uk.publisher.com/contact','uk.publisher.com');
assert.deepEqual(get('<input placeholder="your@example.com"><img src="logo@2x.png"><script>const x="sales@vendor.com"</script><!-- sales@noise.com --><span data-email="sales@hidden.com">Hello</span>'),[]);
assert.equal(get('<p>legal@publisher.com privacy@publisher.com editor@publisher.com support@publisher.com datarequest@publisher.com</p>').length,5);
assert.equal(get('<p>A quoted expert: luke@unrelated.io</p><p>Freelance writer: name@gmail.com</p>').length,2);
assert.equal(get('<p>contact@publisher.com</p>')[0].category,'General enquiries');
assert.equal(get('<p>contact@other.com</p>')[0].relationship,'External email domain · found on this website');
assert.equal(get('<h2>Commercial enquiries</h2><p><a href="mailto:jane@group.com">Email Jane</a></p>')[0].relationship,'External email domain · found on this website');
assert.equal(get('<h2>Commercial enquiries</h2><p>jane@group.com</p><h2>Editorial enquiries</h2><p>writer@group.com</p>').length,2);
assert.equal(get('<h2>Marketers</h2><p><a href="mailto:partnerships@group.com?subject=Hello">Contact us</a> for our media kit.</p>')[0].email,'partnerships@group.com');
assert.equal(get('<p>sales&#64;publisher.com</p>')[0].email,'sales@publisher.com');
assert.equal(get('<a href="mailto:sales%40publisher.com">Email</a>')[0].email,'sales@publisher.com');
assert.equal(get('<p>sales@publisher.com</p><a href="mailto:sales@publisher.com">Email</a>').length,1);
assert.deepEqual(get('<div hidden><p>sales@fake.com</p></div>'),[]);
assert.equal(siteDomainMatches('uk.publisher.com','publisher.com'),true);assert.equal(siteDomainMatches('publisher.com','com'),false);assert.equal(siteDomainMatches('publisher.com','evilpublisher.com'),false);
const links=contactLinks('<a href="/news/team-announces-marketing-tool">Marketing team news</a><a href="/about/how-we-test">How we test</a><a href="/privacy">Contact</a><div hidden><a href="/about/contact">Contact Us</a></div><a href="https://group.com/contact">Contact our experts</a><a href="/advertise">Advertise</a>','https://publisher.com');
assert.deepEqual(links.map(l=>l.url),['https://publisher.com/advertise','https://publisher.com/about/contact','https://group.com/contact']);
assert.deepEqual(extractContacts('<p>sales@other.com</p>','https://untrusted.com/contact','publisher.com'),[]);
assert.equal(extractContacts('<p>sales@group.com</p>','https://group.com/contact','publisher.com',true)[0].relationship,'External email domain · found on a linked contact page');
console.log('PASS: contact relevance, publisher domains, attributed external sales, placeholder/asset/script/attribute exclusions, restored editorial/legal/third-party contacts and exact source URLs, encoded mailto, duplicates, hidden content, crawler routing');

for(const c of get('<p>jane@other.com</p><p>legal@publisher.com</p>')){assert.equal(c.source,'https://uk.publisher.com/contact');assert.deepEqual(c.sources,[c.source]);assert.ok(c.evidence.includes(c.email));}
