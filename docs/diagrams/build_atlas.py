#!/usr/bin/env python3
"""Build the static product-planning atlas. No app code, providers or network calls.

The HTML is the deliverable; this small documentation-only generator keeps SVG
geometry and accessibility consistent. Layout approach: cathrynlavery/diagram-design.
"""
from __future__ import annotations

from html import escape
from pathlib import Path
import json
import math

OUT = Path(__file__).resolve().parent
WIDTH, HEIGHT = 1280, 720
PAPER = '#f5f5f5'
INK = '#2d3142'
MUTED = '#4f5d75'
ACCENT = '#bf4520'


def e(value):
    return escape(str(value), quote=True)


def text(x, y, value, cls='body', anchor='start', extra=''):
    return f'<text x="{x}" y="{y}" class="{cls}" text-anchor="{anchor}" {extra}>{e(value)}</text>'


def rect(x, y, w, h, cls='box', extra=''):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" class="{cls}" {extra}/>'


def node(key, x, y, w, h, title, body=(), tag='', focal=False, pending=False, compact=False):
    for number in (x, y, w, h):
        assert number % 4 == 0, (key, number)
    classes = 'box' + (' focal' if focal else '') + (' pending' if pending else '')
    output = [f'<g data-node="{e(key)}" data-status="{"proposal" if pending else "scope"}">', rect(x, y, w, h, classes, 'data-box="true"')]
    inset = 16 if not compact else 12
    if tag:
        tw = math.ceil((len(tag) * 5.1 + 16) / 4) * 4
        output.append(f'<rect x="{x+inset}" y="{y+12}" width="{tw}" height="16" rx="2" class="tag-box"/>')
        output.append(text(x + inset + 8, y + 23, tag, 'tag'))
    baseline = y + (46 if compact else 56)
    for i, line in enumerate(title.split('\n')):
        output.append(text(x + inset, baseline + i * 20, line, 'node-name'))
    start_body = baseline + (len(title.split('\n')) - 1) * 20 + 24
    for i, line in enumerate(body):
        output.append(text(x + inset, start_body + i * 18, line, 'body'))
    output.append('</g>')
    return ''.join(output)


def state(key, x, y, w, h, title, body=(), focal=False, pending=False):
    classes = 'box state' + (' focal' if focal else '') + (' pending' if pending else '')
    output = [f'<g data-node="{e(key)}">', rect(x, y, w, h, classes, 'data-box="true"'), text(x + 16, y + 32, title, 'node-name')]
    output.extend(text(x + 16, y + 58 + i * 18, line, 'body') for i, line in enumerate(body))
    return ''.join(output) + '</g>'


def route(points, prefix, dashed=False, accent=False, key=''):
    """Orthogonal route with 8px rounded elbows; all coordinates are absolute."""
    for (x1, y1), (x2, y2) in zip(points, points[1:]):
        assert x1 == x2 or y1 == y2, (key, points)
    d = f'M {points[0][0]} {points[0][1]}'
    for i in range(1, len(points) - 1):
        prev, corner, following = points[i-1], points[i], points[i+1]
        incoming = (corner[0] - prev[0], corner[1] - prev[1])
        outgoing = (following[0] - corner[0], following[1] - corner[1])
        radius = min(8, (abs(incoming[0]) + abs(incoming[1])) / 2, (abs(outgoing[0]) + abs(outgoing[1])) / 2)
        sign = lambda a: 1 if a > 0 else -1 if a < 0 else 0
        before = (corner[0] - sign(incoming[0]) * radius, corner[1] - sign(incoming[1]) * radius)
        after = (corner[0] + sign(outgoing[0]) * radius, corner[1] + sign(outgoing[1]) * radius)
        d += f' L {before[0]:g} {before[1]:g} Q {corner[0]} {corner[1]} {after[0]:g} {after[1]:g}'
    d += f' L {points[-1][0]} {points[-1][1]}'
    cls = 'edge' + (' dashed' if dashed else '') + (' accent-edge' if accent else '')
    return f'<path data-edge="{e(key)}" d="{d}" class="{cls}" marker-end="url(#{prefix}-arrow{"-accent" if accent else ""})"/>'


def label(cx, cy, value):
    assert len(value) <= 14, value
    w = math.ceil((len(value) * 7.25 + 20) / 4) * 4
    return f'<g class="edge-label"><rect x="{cx-w/2:g}" y="{cy-10}" width="{w}" height="20" rx="2" fill="{PAPER}"/>{text(cx,cy+4,value,"edge-text","middle")}</g>'


def zone(x, y, w, h, title):
    return rect(x, y, w, h, 'zone') + text(x + 16, y + 24, title, 'zone-title')


def legend(kind='default'):
    if kind == 'blueprint':
        return '<line x1="40" y1="644" x2="1240" y2="644" class="rule"/>' + text(40, 676, 'READ LEFT TO RIGHT', 'tag') + text(260,676,'Above the line: your experience', 'body') + text(740,676,'Below the line: hidden service work', 'body')
    return ''.join([
        '<line x1="40" y1="644" x2="1240" y2="644" class="rule"/>',
        '<line x1="40" y1="672" x2="68" y2="672" class="edge"/>', text(80,676,'Defined product concept', 'body'),
        '<line x1="440" y1="672" x2="468" y2="672" class="edge dashed"/>', text(480,676,'Conditional route / open design', 'body'),
        '<rect x="960" y="664" width="16" height="16" rx="2" class="focal-key"/>', text(988,676,'Editorial focus, not build status', 'body'),
    ])


def figure(slug, title, desc, content, kind='default', diagram_type='architecture'):
    defs = f'''<defs>
      <marker id="{slug}-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="{MUTED}"/></marker>
      <marker id="{slug}-arrow-accent" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="{ACCENT}"/></marker>
    </defs>'''
    return f'''<svg id="{slug}-diagram" data-type="{diagram_type}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-labelledby="{slug}-title {slug}-desc">
    <title id="{slug}-title">{e(title)}</title><desc id="{slug}-desc">{e(desc)}</desc>{defs}
    <rect x="0" y="0" width="1280" height="720" fill="{PAPER}"/>
    {text(40,48,title,'figure-title')}{text(40,80,desc,'figure-deck')}
    {content}{legend(kind)}
    </svg>'''


sections = []

# 01 — Product suite: nine concepts, one editorial focal node.
p = 'suite'
s = zone(40,484,1200,144,'SHARED CAPABILITIES — SUPPORT BOTH SOLO AND GROUP MODES')
s += route([(280,164),(384,164)],p,key='entry-to-solo')
s += route([(704,184),(896,184)],p,key='solo-to-group',dashed=True)
s += route([(544,256),(544,316)],p,key='solo-to-positions')
s += route([(1068,256),(1068,316)],p,key='group-to-positions')
s += route([(280,376),(384,376)],p,key='engine-to-status')
s += label(332,144,'DEFAULT') + label(800,164,'BUILD TOGETHER') + label(332,356,'STATUS')
s += node('suite-entry',40,112,240,104,'Mobile web / PWA',['App or Messages link'],'ENTRY')
s += node('suite-solo',384,112,320,144,'Your picks & parlays',['Say your take or choose picks.','Review the exact bet.','Place it with your own money.'],'PRIMARY EXPERIENCE',focal=True)
s += node('suite-group',896,112,344,144,'Build with friends',['Share a link; each adds a leg','and money. Admin submits','one pooled, all-must-hit parlay.'],'OPTIONAL GROUP MODE')
s += node('suite-engine',40,316,240,120,'Market & trade engine',['Quotes, orders, results,','reconciliation and money out.'],'SHARED INFRASTRUCTURE')
s += node('suite-positions',384,316,856,120,'Your live positions',['Track your exposure, available exits, results and withdrawable funds.','Group cash-out permissions and ownership mechanics still need approval.'],'MANAGE THE BET')
s += state('suite-ai',64,520,264,96,'AI Co-Pilot',['Clarify intent; find real markets.','Never invent a bet or spend.'])
s += state('suite-money',360,520,264,96,'Accounts & money',['Login, funding, recovery,','limits and withdrawals.'])
s += state('suite-social',656,520,264,96,'Squads & sharing',['Chat, Tail, Fade, invites,','live Sweat and notifications.'])
s += state('suite-business',952,520,264,96,'Fuel & business',['AI credits, disclosed builder','fees and contingent rewards.'])
sections.append(dict(id=p,number='01',title='The entire product suite',subtitle='Solo is the core. A shared parlay is an optional mode—not the whole app.',svg=figure(p,'One product. Solo at the center.','The same bet builder branches into personal betting or an optional pooled group parlay.',s),notes=[('Confirmed product shape','Make your own picks or parlays first. A link can bring friends into a collaborative group parlay.'),('Read this as a plan','These are target capabilities, not screens, implemented services or a claim that real-money integrations work today.')]))

# 02 — Solo service blueprint: six stages and a real visibility boundary.
p = 'solo'
s = ''
stages = ['Say it','Clarify','Review','Get ready','Place','Manage']
customer = [('Give your take','Or choose your own picks.'),('Choose the meaning','Only when it is ambiguous.'),('Approve exact terms','Picks, stake, fees, return.'),('Sign in / add funds','Only if not already ready.'),('Confirm placement','Your explicit authorization.'),('Watch / exit','Cash out, claim, withdraw.')]
front = [('Composer + games','Your opinion comes first.'),('Concrete options','No quiet substitutions.'),('Persistent slip','One real bet or true parlay.'),('Keep your context','Resume with a fresh quote.'),('Truthful order state','Pending is not filled.'),('Your position','Value, status and money out.')]
back = [('Resolve the event','Actual game and timing.'),('Match contracts','Statistic, line and rules.'),('Price and validate','Combined quote if needed.'),('Verify + reconcile','Identity and actual funds.'),('Sign and submit','Supported venue + consent.'),('Track and reconcile','Sell or redeem, then payout.')]
for i,name in enumerate(stages):
    x=104+i*192
    s += f'<rect x="{x}" y="112" width="176" height="48" fill="none" data-stage="solo-stage-{i}"/>'
    s += text(x+88,126,f'0{i+1}','tag','middle') + text(x+88,150,name,'node-name','middle')
for layer,y,items in [('customer',192,customer),('frontstage',328,front),('backstage',472,back)]:
    s += f'<g data-layer="{layer}">'
    for i,(name,detail) in enumerate(items):
        x=104+i*192
        focal=layer=='frontstage' and i==2
        cls='box blueprint-cell' + (' backstage' if layer=='backstage' else '') + (' focal' if focal else '')
        s += f'<g data-cell="{layer}-{i}">{rect(x,y,176,80,cls,f"data-stage=\"solo-stage-{i}\" data-name=\"{e(name)}\" data-box=\"true\"")}{text(x+88,y+30,name,"node-name","middle")}{text(x+88,y+56,detail,"body","middle")}</g>'
    s += '</g>'
s += text(88,224,'YOU','tag','end') + text(88,360,'APP','tag','end') + text(88,504,'BACKSTAGE','tag','end')
s += '<line x1="104" y1="300" x2="1240" y2="300" class="rule" data-role="interaction"/>'
s += '<line x1="104" y1="440" x2="1240" y2="440" class="visibility-line" data-role="visibility"/>'
s += text(104,428,'LINE OF VISIBILITY — THE MONEY-MOVING COMPLEXITY STAYS BELOW THIS LINE','tag')
s += text(104,608,'One clear prediction can be one bet. Multiple legs mean one actual all-must-hit parlay.','body')
sections.append(dict(id=p,number='02',title='The primary solo journey',subtitle='The customer sees a simple path; Gambo owns the complex work underneath.',svg=figure(p,'From a take to your own position.','A six-stage service blueprint separates what the user does from the hidden work that makes it safe.',s,'blueprint','service-blueprint'),notes=[('Confirmation, not interrogation','Ask focused questions when meaning is unclear. Every placement ends with an exact review of the bet, total cost and quoted return.'),('Money stays explicit','Login, verification or funding can interrupt the flow. Preserve the draft, refresh expired terms and never auto-place on return.')]))

# 03 — Intent grounding. Representative utterances become a durable reviewed artifact.
p = 'meaning'
s = route([(360,216),(480,216)],p,key='specific-input-upper')
s += route([(360,456),(480,456)],p,key='ambiguous-input-lower')
s += route([(760,288),(880,288)],p,key='matched-to-slip')
s += route([(760,472),(880,472)],p,key='chosen-to-slip')
s += label(820,268,'EXACT MATCH') + label(820,452,'USER CHOICE')
s += node('meaning-vibe',40,384,320,144,'“Denver has a bad game.”',['A stance, not a precise market.','Losing, low scoring and failing','to cover are different bets.'],'AMBIGUOUS INPUT')
s += node('meaning-specific',40,144,320,144,'“Bo throws 2+ picks.”',['A specific interception prediction.','Equivalent wording: 2+ INTs','means over 1.5 interceptions.'],'SPECIFIC INPUT')
s += rect(480,144,280,416,'box')
s += '<g data-node="meaning-resolver">' + text(496,170,'AI + CANONICAL MARKETS','tag') + text(496,200,'Resolve, do not guess.','node-name')
s += text(496,238,'Exact statement','node-name') + text(496,264,'Match the same stat, threshold','body') + text(496,282,'and settlement conditions.','body')
s += '<line x1="496" y1="316" x2="744" y2="316" class="rule"/>'
s += text(496,350,'Ambiguous statement','node-name') + text(496,376,'Offer actual available options:','body') + text(496,402,'Lose · score below a line ·','body') + text(496,420,'fail to cover. User chooses.','body')
s += text(496,510,'Missing market? Say so.','node-name') + text(496,536,'No automatic semantic swap.','body') + '</g>'
s += rect(880,144,360,416,'box focal')
s += '<g data-node="meaning-artifact">' + text(900,170,'DURABLE DRAFT → USER REVIEW','tag') + text(900,204,'The exact slip','node-name')
fields=[('GAME','Verified event and time'),('PREDICTION','Listed contract + selected side'),('THRESHOLD','e.g. Over 1.5 interceptions'),('STAKE','Your explicit maximum amount'),('QUOTE','Costs, return, limits and expiry'),('CONSENT','This exact revision before placing')]
for i,(name,value) in enumerate(fields):
    yy=242+i*48
    s+=text(900,yy,name,'tag')+text(900,yy+20,value,'body')
s+='</g>'
s+=text(40,608,'Examples explain meaning only. They do not assert that a particular prop is available or quoted.','body')
sections.append(dict(id=p,number='03',title='What the AI actually does',subtitle='Natural language becomes inspectable selections—not hidden guesses or an automatic trade.',svg=figure(p,'An opinion becomes an exact, reviewable bet.','The Co-Pilot matches precise statements and asks the user to choose when different meanings remain.',s,diagram_type='data-flow'),notes=[('Your clarification rule','“Two interceptions” is not “NO on two passing touchdowns.” Team total under 20 is not a game-total under.'),('A real combined price','Once the picks are chosen, a parlay needs the venue’s combined quote. No multiplied marginal probabilities or fake payout figures.')]))

# 04 — Group swimlane, seven meaningful actions.
p='group'
s=''
for yy in (112,244,376,508,632):
    s+=f'<line x1="40" y1="{yy}" x2="1240" y2="{yy}" class="rule"/>'
for yy,first,second in [(156,'CREATOR','/ ADMIN'),(288,'EACH','MEMBER'),(420,'AI /','GAMBO'),(552,'POOL /','VENUE')]:
    s+=text(56,yy,first,'tag')+text(56,yy+18,second,'tag')
s+=route([(376,176),(392,176),(392,308),(408,308)],p,key='invite-to-member')
s+=route([(584,308),(600,308),(600,440),(616,440)],p,key='member-to-ai')
s+=route([(792,440),(808,440),(808,308),(824,308)],p,key='clarify-with-owner')
s+=route([(1000,308),(1016,308),(1016,176),(1032,176)],p,key='entry-to-admin')
s+=route([(1120,216),(1120,524)],p,key='admin-to-submit')
s+=route([(1032,572),(912,572),(912,488)],p,key='confirmed-to-receipts')
s+=node('group-invite',200,136,176,80,'Share the link',['Invite your people.'],'START GROUP',compact=True)
s+=node('group-entry',408,260,176,96,'Pick + contribution',['Your wallet, your leg.'],'MEMBER INPUT',compact=True)
s+=node('group-clarify',616,392,176,96,'Resolve meaning',['Ask the pick owner.'],'AI CLARIFIES',compact=True)
s+=node('group-approve',824,260,176,96,'Approve your entry',['Only your money.'],'YOUR AUTHORITY',compact=True)
s+=node('group-admin',1032,136,176,80,'Finalize + submit',['Creator/admin action.'],'FINAL REVIEW',focal=True,compact=True)
s+=node('group-place',1032,524,176,96,'One pooled parlay',['All original legs count.'],'SUPPORTED ROUTE',compact=True)
s+=node('group-receipts',824,392,176,96,'Receipts + Sweat',['Actual financial state.'],'GAMBO UPDATES',compact=True)
sections.append(dict(id=p,number='04',title='The optional group-parlay journey',subtitle='Each person owns their pick. The creator/admin submits the final combined parlay.',svg=figure(p,'Contribute separately. Place together.','Members bring a pick and money; AI resolves discrepancies with the owner; the admin submits one pooled parlay.',s,diagram_type='swimlane'),notes=[('Confirmed authority','No unanimous pick veto. Other members do not get to rewrite your pick. Once placed, the parlay’s legs are fixed.'),('Still needs decisions','Contribution lock/refund rules, final quote authority and treatment of an unquotable leg need explicit pool rules before launch.')]))

# 05 — True pool, not separately tailed bets. Nine concepts with fanned ports.
p='pool'
s=''
for pts,key in [([(280,192),(320,192),(320,328),(360,328)],'a-contributes'),([(280,360),(360,360)],'b-contributes'),([(280,528),(304,528),(304,400),(360,400)],'c-contributes'),([(600,368),(704,368)],'pool-to-parlay'),([(824,432),(824,472)],'outcome-to-distribution'),([(944,496),(956,496),(956,192),(1000,192)],'a-proceeds'),([(944,528),(972,528),(972,360),(1000,360)],'b-proceeds'),([(944,560),(988,560),(988,528),(1000,528)],'c-proceeds')]:
    s+=route(pts,p,key=key,dashed=key.endswith('proceeds'))
s+=label(652,348,'POOLED STAKE')
for key,name,yy in [('a','Member A',136),('b','Member B',304),('c','Member C',472)]:
    s+=node(f'pool-wallet-{key}',40,yy,240,112,name+'’s wallet',['Only the amount committed','enters this group pool.'],'PERSONAL FUNDING')
    s+=node(f'pool-return-{key}',1000,yy,240,112,name+'’s wallet',['Receives the member’s','authorized share of proceeds.'],'MONEY OUT')
s+=node('pool-escrow',360,304,240,128,'Dedicated pool',['Ownership, signing authority','and recovery need a verified','pool-specific design.'],'ARCHITECTURE GATE',pending=True)
s+=node('pool-position',704,304,240,128,'One true parlay',['A single combined position.','Not three independent bets.','Every original leg still counts.'],'POOLED POSITION',focal=True)
s+=node('pool-proceeds',704,472,240,112,'Allocate net proceeds',['Split rule and fee treatment','need founder approval.'],'POLICY OPEN',pending=True)
sections.append(dict(id=p,number='05',title='Where the pooled money goes',subtitle='Own wallets are the entry point. Contributions then become a real shared position.',svg=figure(p,'Shared money. Clearly defined ownership.','Separate wallets fund a dedicated pool; one combined position generates proceeds distributed under approved rules.',s),notes=[('Not a free SDK feature','A normal personal Deposit Wallet does not, by itself, establish secure multi-owner claims. Pool control, provider acceptance and distribution must be proved.'),('Proposal, not a locked rule','Stake-proportional payouts are the recommendation; cash-out rights, refunds and fee allocation are still open. Three members here are illustrative, not a limit.')]))

# 06 — Social distribution distinguishes room membership, joining a pool and personal Tail/Fade.
p='social'
s=''
for pts,key,dashed in [([(280,360),(360,360)],'link-to-room',False),([(480,304),(480,264)],'room-to-chat',False),([(360,200),(280,200)],'room-alerts',True),([(600,340),(648,340),(648,200),(704,200)],'open-group-draft',False),([(944,200),(1000,200)],'contribute-to-pool',False),([(600,376),(672,376),(672,528),(704,528)],'open-shared-take',False),([(944,528),(1000,528)],'tail-to-own-review',False),([(1120,584),(1120,624),(480,624),(480,584)],'new-receipt-shared',True),([(360,528),(312,528),(312,432),(160,432),(160,416)],'share-to-messages',True)]:
    s+=route(pts,p,key=key,dashed=dashed)
s+=label(800,604,'SHARE AGAIN')
s+=node('social-message',40,304,240,112,'Messages link',['A share snapshot, not a live','trading widget in iMessage.'],'DISTRIBUTION')
s+=node('social-open',360,304,240,112,'Open Gambo',['View context; join the room','without an install wall.'],'MOBILE WEB')
s+=node('social-chat',360,136,240,128,'Squad Room',['Chat, Co-Pilot, presence,','live Sweat and position cards.'],'SOCIAL LAYER')
s+=node('social-alerts',40,136,240,128,'Optional notifications',['Installed supported PWA','plus user permission.','In-app history stays primary.'],'DEVICE DEPENDENT')
s+=node('social-draft',704,136,240,128,'Add a pick + stake',['Participation in the shared','group parlay—not a personal','copy of someone else’s bet.'],'OPEN GROUP DRAFT')
s+=node('social-joinpool',1000,136,240,128,'Join the shared pool',['An explicit contribution','creates the agreed pool claim.'],'GROUP PARTICIPATION')
s+=node('social-tailfade',704,472,240,112,'Tail / Fade',['Same selections, or a clear','opposing/countertake draft.'],'SHARED EXISTING TAKE')
s+=node('social-ownbet',1000,472,240,112,'Your own new bet',['Fresh quote, your own funds','and separate confirmation.'],'PERSONAL POSITION')
s+=node('social-reshare',360,472,240,112,'Share the receipt',['Actual state, permissions','and privacy respected.'],'VERIFIED CONTEXT')
sections.append(dict(id=p,number='06',title='Sharing, Squad Rooms, Tail and Fade',subtitle='Joining a room, contributing to a pool and copying a bet are different actions.',svg=figure(p,'One link. Clearly different kinds of participation.','A link opens Gambo; contributors can join an open group draft while Tail and Fade create separately authorized personal bets.',s,diagram_type='flowchart'),notes=[('No accidental financial commitment','Opening a link or joining a room does not spend money. Sharing never grants another person authority over your wallet.'),('Fresh state matters','Tail/Fade requires a current quote. Cached Messages previews are not live odds, presence counts or execution receipts.')]))

# 07 — Dense state map, not a promise of instant fill or immediate post-game cash.
p='lifecycle'
s=''
for pts,key,dashed in [([(264,192),(360,192)],'filled',False),([(152,240),(152,352)],'pending-status',True),([(264,408),(312,408),(312,216),(360,216)],'reconciled-fill',True),([(264,440),(296,440),(296,636),(1120,636),(1120,464)],'no-fill',True),([(472,240),(472,352)],'game-final',False),([(472,464),(472,520)],'venue-resolved',False),([(584,568),(936,568),(936,272),(728,272),(728,240)],'claim-confirmed',False),([(552,240),(552,312),(744,312),(744,352)],'request-sale',True),([(840,352),(840,240)],'sale-filled',True),([(904,192),(1000,192)],'bank-paid',False)]:
    s+=route(pts,p,key=key,dashed=dashed)
s+=label(312,172,'FILLED')+label(196,296,'PENDING')+label(510,296,'FINAL')+label(520,492,'RESOLVED')+label(648,292,'SELL REQUEST')+label(874,296,'SOLD')+label(952,172,'PAID')+label(1040,616,'NO FILL')
s+=state('life-submitted',40,144,224,96,'Submitted',['Not yet a confirmed position.'])
s+=state('life-live',360,144,224,96,'Live position',['Actual exposure and value.'],focal=True)
s+=state('life-available',680,144,224,96,'Money available',['Reconciled proceeds,','not an optimistic credit.'])
s+=state('life-paid',1000,144,240,96,'Bank payout confirmed',['A separate provider process.'])
s+=state('life-reconcile',40,352,224,112,'Reconcile status',['Unknown is not failed.','Check the existing order;','do not blindly buy again.'])
s+=state('life-resolution',360,352,224,112,'Await venue resolution',['Game final is not enough.','Disputes can delay claiming.'])
s+=state('life-redeem',360,520,224,96,'Claim with authority',['Confirm actual redemption.'])
s+=state('life-sale',680,352,224,112,'Review an exit quote',['Solo: your position.','Group: own-share exit is','a proposal, not approved.'],pending=True)
s+=state('life-failure',1000,352,240,112,'Not placed',['Definitive no-fill outcome.','Show true reserved/available','funds and recovery actions.'])
sections.append(dict(id=p,number='07',title='Live positions, exits, results and money out',subtitle='The customer sees simple status; the product must keep these financial events distinct.',svg=figure(p,'From placing a bet to getting your money out.','Confirmed positions can be sold or resolved and redeemed; funds become available before a separately confirmed bank payout.',s,diagram_type='state'),notes=[('Group exit remains a recommendation','Proposed UX: everyone may cash out their own financial share without selling others’ units. This needs approval and partial-sale/ownership support. It never removes a leg.'),('No invented availability','No buyer, stale quote, suspension or unresolved result can mean waiting. Show the actual state; never guarantee a fill, profit or instant payout.')]))

# 08 — Target systems, all explicitly not yet integrated.
p='systems'
s=''
for pts,key,dashed in [([(320,192),(480,192)],'client-to-api',False),([(260,136),(260,112),(1060,112),(1060,136)],'client-to-privy',False),([(480,216),(416,216),(416,392),(320,392)],'api-to-resolver',False),([(620,248),(620,352)],'api-to-worker',False),([(180,464),(180,520)],'reference-reads',True),([(320,432),(480,432)],'resolved-draft',False),([(760,408),(920,408)],'durable-events',False),([(1200,408),(1224,408),(1224,96),(180,96),(180,136)],'private-room-updates',True),([(620,464),(620,520)],'provider-actions',False),([(760,432),(840,432),(840,568),(920,568)],'fiat-operations',False)]:
    s+=route(pts,p,key=key,dashed=dashed)
s+=label(400,172,'INTENT')+label(678,304,'DURABLE JOB')+label(840,388,'EVENTS')
s+=node('systems-web',40,136,280,112,'Mobile web / PWA',['Solo, Groups, slip, live','positions and notifications.'],'CUSTOMER SURFACE')
s+=node('systems-api',480,136,280,112,'Gambo API + policy',['Eligibility, ownership, budget','and exact user consent.'],'TRUSTED CONTROL',focal=True)
s+=node('systems-privy',920,136,280,112,'Privy identity + signer',['Apple / SMS / passkeys,','user-controlled signing.'],'TARGET INTEGRATION')
s+=node('systems-ai',40,352,280,112,'AI + market resolver',['Interpret intent; resolve actual','contracts and clarify meaning.'],'CONSTRAINED TOOLS')
s+=node('systems-worker',480,352,280,112,'Financial workers',['Intents, pool coordination*,','fills and reconciliation.'],'DURABLE OPERATIONS')
s+=node('systems-data',920,352,280,112,'Postgres + Realtime',['Private Rooms, permissions','and immutable operation state.'],'TARGET: SUPABASE')
s+=node('systems-kalshi',40,520,280,96,'Kalshi reference feed',['Rule-equivalent price data.'],'READ ONLY',compact=True)
s+=node('systems-venue',480,520,280,96,'Polymarket + Relayer',['Current SDK; approved Combo path.'],'VENUE + WALLET OPS',compact=True)
s+=node('systems-fiat',920,520,280,96,'Approved fiat providers',['Apple Pay where supported; bank exit.'],'MONEY ROUTE',compact=True)
sections.append(dict(id=p,number='08',title='The shared technical foundation',subtitle='One set of services supports both modes. Pooling adds a real new financial-control requirement.',svg=figure(p,'One foundation. Two ways to participate.','User-facing simplicity relies on authenticated policy, durable operations and separately approved financial providers.',s),notes=[('The difficult new component','*Pool coordination means verified ownership claims, submission authority, exits and distributions. A personal wallet SDK does not automatically provide that design.'),('Provider gates, not a region trick','Account entitlements, jurisdiction, funding/withdrawal coverage, private Realtime identity and data-use rights must be proved. No excluded-user bypass route is shown.')]))

# 09 — Business model: three distinct flows, not three guaranteed revenue streams.
p='business'
s=''
for yy,first,second in [(176,'TRADING','FEES'),(368,'AI','CREDITS'),(560,'PROGRAM','INCENTIVES')]:
    s+=text(40,yy,first,'tag')+text(40,yy+18,second,'tag')
for yy in (192,384,576):
    s+=route([(440,yy),(552,yy)],p,key=f'business-left-{yy}')
    s+=route([(840,yy),(960,yy)],p,key=f'business-right-{yy}')
s+=node('business-volume',200,136,240,112,'Matched trading volume',['Actual filled notional—not','deposits or requested bets.'],'REAL FINANCIAL ACTIVITY')
s+=node('business-fee',552,136,288,112,'Enabled builder fees',['Current documented maximum:','1% taker / 0.5% maker.'],'DISCLOSED + ATTRIBUTED',focal=True)
s+=node('business-feepaid',960,136,280,112,'Accrued, then paid',['Track actual settlement,','denomination and payout.'],'REVENUE ACCOUNTING')
s+=node('business-fuel',200,328,240,112,'Fuel allowance / purchase',['Concept: 3 free per week;','paid credit pack at $4.99.'],'REQUESTED COMMERCIAL MODEL')
s+=node('business-ledger',552,328,288,112,'Separate AI-credit ledger',['Reserve, consume, release, refund.','Pack size and unit costs are open.'],'NO WAGERING BALANCE MIX')
s+=node('business-aiwork',960,328,280,112,'Delivered AI work',['Drafting and supported analysis.','Auto-hedge authority stays separate.'],'MEASURE COST + QUALITY')
s+=node('business-entitlement',200,520,240,112,'Program eligibility',['Account/tier permission','must actually be granted.'],'PROVIDER DEPENDENCY')
s+=node('business-reward',552,520,288,112,'Approved rewards',['Contingent incentives—not','a promised Sunday airdrop.'],'NOT BASELINE REVENUE',pending=True)
s+=node('business-rewardpaid',960,520,280,112,'Recognized payments',['Count only actual earned','and paid provider rewards.'],'NO GUARANTEED YIELD')
sections.append(dict(id=p,number='09',title='Fuel, builder fees and rewards',subtitle='Monetization supports the product; it must not hide costs or block access to existing money.',svg=figure(p,'How Gambo earns, without mixing the money.','Disclosed trade fees, separately purchased AI credits and contingent provider incentives have different earning and delivery rules.',s,diagram_type='flowchart'),notes=[('Not a paywall on your money','Position monitoring, manual cash-out, claiming and withdrawing must not require buying Fuel. Paid credits never grant automatic trading authority.'),('Economics still need proof','Fee entitlements, payment acceptance and per-action AI costs are unverified. An 85% margin and automatic weekly rewards are not established facts.')]))

CSS = '''
:root{--paper:#f5f5f5;--paper2:#ececec;--ink:#2d3142;--muted:#4f5d75;--soft:#5a6580;--rule:#bfc0c0;--accent:#bf4520;--tint:rgba(191,69,32,.07);--sans:'Geist',Arial,system-ui,sans-serif;--serif:'Instrument Serif',Georgia,serif;--mono:'Geist Mono',ui-monospace,'SFMono-Regular',Consolas,monospace}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);font-size:16px;line-height:1.6}a{color:inherit;text-decoration:none}a:focus-visible,summary:focus-visible,.diagram-container:focus-visible{outline:2px solid var(--accent);outline-offset:5px}.page{max-width:1440px;margin:auto;padding:48px 48px 64px;min-width:0}.masthead{display:flex;align-items:center;justify-content:space-between;gap:24px;padding-bottom:20px;border-bottom:1px solid var(--rule)}.brand{font-size:23px;font-weight:600;letter-spacing:-1px}.document-label,.eyebrow{font-family:var(--mono);font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:var(--muted)}.masthead .document-label{text-align:right}.cover{display:grid;grid-template-columns:1.3fr 1fr;gap:80px;align-items:end;padding:56px 0 36px}.cover h1{font-family:var(--serif);font-size:68px;line-height:1.05;font-weight:400;letter-spacing:-2px;margin:12px 0 24px}.cover h1 em{color:var(--accent);font-weight:400}.lede{font-size:18px;line-height:1.7;max-width:660px;color:var(--muted);margin:0}.cover-status{border-top:1px solid var(--rule)}.status-row{padding:14px 0;border-bottom:1px solid var(--rule)}.status-row dt{font-family:var(--mono);font-size:9px;letter-spacing:1px;color:var(--muted);margin-bottom:5px}.status-row dd{margin:0;font-size:14px;line-height:1.6}.cover-note{font-size:12px;color:var(--muted);margin:16px 0 32px}.toc{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--rule);border-radius:6px;overflow:hidden;margin-bottom:28px}.toc a{padding:14px 18px;border-bottom:1px solid var(--rule);font-size:13px;display:flex;gap:12px;align-items:center}.toc a:nth-last-child(-n+3){border-bottom:0}.toc a:not(:nth-child(3n)){border-right:1px solid var(--rule)}.toc a:hover{background:var(--paper2)}.toc .toc-number{font-family:var(--mono);font-size:10px;color:var(--accent)}.atlas-section{padding:48px 0;border-top:1px solid var(--rule);scroll-margin-top:24px;min-width:0}.section-heading{display:grid;grid-template-columns:1.1fr 1fr;gap:48px;align-items:end;margin-bottom:24px}.section-heading h2{font-family:var(--serif);font-size:35px;line-height:1.2;font-weight:400;letter-spacing:-.7px;margin:8px 0 0}.section-heading p{font-size:14px;color:var(--muted);line-height:1.8;margin:0}.diagram-container{width:100%;max-width:100%;min-width:0;overflow-x:auto;border:1px solid var(--rule);border-radius:6px;background:var(--paper)}.diagram-container svg{width:100%;min-width:1280px;height:auto;display:block}.figure-title{font-family:var(--serif);font-size:32px;font-weight:400;fill:var(--ink)}.figure-deck{font-family:var(--sans);font-size:12px;fill:var(--muted)}svg .box{fill:#fff;stroke:var(--muted);stroke-width:1;rx:8}svg .state{fill:#fff}svg .focal{fill:var(--tint);stroke:var(--accent);stroke-width:1.2}svg .pending{stroke-dasharray:5 4}svg .backstage{fill:rgba(45,49,66,.035)}svg .zone{fill:rgba(45,49,66,.02);stroke:var(--rule);stroke-width:1}svg .node-name{font-family:var(--sans);font-size:16px;font-weight:600;fill:var(--ink)}svg .body{font-family:var(--sans);font-size:12px;font-weight:400;fill:var(--muted)}svg .tag{font-family:var(--mono);font-size:8px;font-weight:500;letter-spacing:.7px;fill:var(--soft)}svg .tag-box{fill:var(--paper);stroke:var(--rule);stroke-width:.6}svg .zone-title{font-family:var(--mono);font-size:9px;letter-spacing:.8px;fill:var(--soft)}svg .edge{fill:none;stroke:var(--muted);stroke-width:1.25;stroke-linejoin:round;stroke-linecap:round}svg .edge.dashed{stroke-dasharray:5 4}svg .accent-edge{stroke:var(--accent)}svg .edge-text{font-family:var(--mono);font-size:12px;fill:var(--muted)}svg .rule{stroke:var(--rule);stroke-width:1}svg .visibility-line{stroke:var(--ink);stroke-opacity:.65;stroke-width:2}svg .focal-key{fill:var(--tint);stroke:var(--accent);stroke-width:1}.section-notes{display:grid;grid-template-columns:1.3fr 1fr;gap:48px;padding:20px 0 0}.section-notes h3{font-size:13px;font-weight:600;margin:0 0 7px}.section-notes p{font-size:13px;line-height:1.8;color:var(--muted);margin:0}.scroll-hint{font-size:11px;letter-spacing:.2px;color:var(--muted);margin:10px 0 0;display:none}.decisions{margin-top:16px;padding:40px 0;border-top:1px solid var(--rule)}.decisions h2{font-family:var(--serif);font-size:36px;line-height:1.2;font-weight:400;margin:8px 0 16px}.decision-table{width:100%;border-collapse:collapse;font-size:13px;margin:24px 0}.decision-table th,.decision-table td{padding:16px 14px;border-bottom:1px solid var(--rule);vertical-align:top;text-align:left}.decision-table th{font-family:var(--mono);font-size:9px;letter-spacing:1px;color:var(--muted);font-weight:500}.decision-table td:first-child{width:20%;font-weight:600}.decision-table td:last-child{color:var(--muted)}.fine-print{font-size:12px;color:var(--muted);line-height:1.9}.colophon{display:flex;justify-content:space-between;gap:40px;padding-top:28px;border-top:1px solid var(--rule);font-size:11px;color:var(--muted);line-height:1.8}.colophon p{margin:0}.back-link{font-size:12px;color:var(--accent);white-space:nowrap}@media(max-width:900px){.page{padding:24px 20px 40px}.cover{grid-template-columns:1fr;gap:32px;padding:36px 0 24px}.cover h1{font-size:54px}.lede{font-size:16px}.toc{grid-template-columns:1fr 1fr}.toc a:not(:nth-child(3n)){border-right:0}.toc a:nth-last-child(-n+3){border-bottom:1px solid var(--rule)}.toc a:last-child{border-bottom:0}.toc a:nth-child(odd){border-right:1px solid var(--rule)}.section-heading{grid-template-columns:1fr;gap:16px}.section-heading h2{font-size:30px}.section-notes{grid-template-columns:1fr;gap:18px}.scroll-hint{display:block}.atlas-section{padding:32px 0}.colophon{display:block}.colophon p+p{margin-top:15px}.decision-table{font-size:12px}.decision-table th,.decision-table td{padding:12px 8px}.masthead .document-label{font-size:8px;max-width:180px}.document-label{font-size:9px}}@media print{@page{size:A3 landscape;margin:16mm}body{print-color-adjust:exact;-webkit-print-color-adjust:exact}.page{max-width:none;padding:0}.masthead,.toc,.scroll-hint,.back-link{display:none}.cover{break-after:page;min-height:75vh}.cover-note{display:none}.atlas-section{break-before:page;break-inside:avoid;padding:12px 0 0;border-top:0}.section-heading{margin-bottom:16px}.section-notes{padding-top:12px;gap:32px}.diagram-container{overflow-x:visible;border:0;border-radius:0}.diagram-container svg{min-width:0}.section-heading h2{font-size:28px}.section-heading p,.section-notes p{font-size:11px}.decisions{break-before:page}.colophon{margin-top:24px}}@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
'''

def section_html(section):
    notes=''.join(f'<div><h3>{e(title)}</h3><p>{e(body)}</p></div>' for title,body in section['notes'])
    return f'''<section class="atlas-section" id="{section['id']}" aria-labelledby="{section['id']}-heading">
      <header class="section-heading"><div><div class="eyebrow">{section['number']} / product atlas</div><h2 id="{section['id']}-heading">{e(section['title'])}</h2></div><p>{e(section['subtitle'])}</p></header>
      <div class="diagram-container" role="region" aria-label="{e(section['title'])}; horizontally scrollable diagram" tabindex="0">{section['svg']}</div>
      <p class="scroll-hint">Swipe or scroll sideways inside the diagram to read it at full size.</p>
      <div class="section-notes">{notes}</div>
    </section>'''

nav=''.join(f'<a href="#{section["id"]}"><span class="toc-number">{section["number"]}</span>{e(section["title"])}</a>' for section in sections)
body=''.join(section_html(section) for section in sections)
HTML=f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="description" content="A documentation-only visual atlas of Gambo: solo bets, optional pooled group parlays, AI, social, money, architecture and monetization."><title>Gambo — historical product exploration (superseded)</title><style>{CSS}</style></head>
<body><main class="page" id="top">
<header class="masthead"><span class="brand">Gambo / Historical product atlas</span><span class="document-label">Superseded exploration · v0.2<br>Not a current blueprint · 23 October 2026</span></header>
<p class="cover-note"><strong>SUPERSEDED: the pooled-group model in these historical diagrams is rejected. Current Phase 2 uses a shared Squad draft with independently authorized personal positions. No pooled funds or admin custody.</strong> Build from the <a href="../PRD.md">current PRD</a> and <a href="../BUILD-PLAN.md">Phase 1 tasks</a>, not the diagrams below.</p>
<div class="cover"><div><span class="eyebrow">SUPERTAKE FOR SPORTS / THE WHOLE SYSTEM</span><h1>Your take.<br><em>The entire product.</em></h1><p class="lede">Make your own picks or parlays first. Bring friends in when you want to build one together. One intuitive experience, with the actual financial rules made explicit.</p></div><dl class="cover-status"><div class="status-row"><dt>CONFIRMED — CORE</dt><dd>Solo betting is the default. Exact interpretation and user confirmation before placement.</dd></div><div class="status-row"><dt>CONFIRMED — OPTIONAL MODE</dt><dd>Friends contribute picks and money to one pooled, all-must-hit parlay. The creator/admin submits.</dd></div><div class="status-row"><dt>OPEN — NOT SILENTLY APPROVED</dt><dd>Pool ownership, payout splits, refund rules and cash-out authority. Own-share cash-out is a recommendation.</dd></div><div class="status-row"><dt>STATUS — PLANNING, NOT A LIVE PRODUCT</dt><dd>Provider permissions, funded execution, custody/control design and financial operations remain unproved.</dd></div></dl></div>
<p class="cover-note">Read 01 for the whole suite, then zoom into a journey. Solid boxes describe the intended product; dashed boxes mark open designs and dashed arrows mark conditional routes. No app code or money-moving functionality is introduced by this document.</p>
<nav class="toc" aria-label="Product atlas chapters">{nav}</nav>
{body}
<section class="decisions" id="decisions"><span class="eyebrow">BEFORE THE NEXT BUILD DECISION</span><h2>What is settled. What still needs your call.</h2><p class="fine-print">This atlas follows the latest conversation. Earlier independent-basket wording and the original “never pool funds” blanket rule are superseded for the optional group mode. A separate wallet is the funding entry point, not proof of non-custodial pooled ownership.</p>
<table class="decision-table"><thead><tr><th>Area</th><th>Settled direction</th><th>Still open / must be proved</th></tr></thead><tbody>
<tr><td>Core product</td><td>Your own picks or your own real parlays. Group creation is optional.</td><td>Final screen design, supported inventory, stakes/leg limits and in-play entry policy.</td></tr>
<tr><td>AI meaning</td><td>Clarify ambiguities; show concrete available choices; confirm exact selections before placing.</td><td>Model/tool selection, evaluation, response latency and credit cost.</td></tr>
<tr><td>Group participation</td><td>Each contributor brings a leg and money. Own-wallet contributions fund one pooled parlay. Admin submits; members do not veto each other’s picks.</td><td>Final financial authorization, quote changes, cutoff, unquotable legs, leaving/refunds and permissioned pool execution.</td></tr>
<tr><td>Ownership & exits</td><td>Actual member financial claims must be protected; a cash-out does not delete a leg.</td><td>Stake-proportional payouts and individual own-share exits are proposals. Authority, partial-sale support, costs and minimum sizes need approval/verification.</td></tr>
<tr><td>Social experience</td><td>Messages sharing, Gambo Rooms, chat, Co-Pilot, Tail/Fade, live Sweat and optional notifications.</td><td>Private/public share scope, financial leaderboard privacy, exact counterpart semantics and moderation policies.</td></tr>
<tr><td>Money & providers</td><td>Invisible routine wallet UX; explicit funding, actual fills, supported sale/redemption and verified withdrawal.</td><td>User/operator eligibility, Privy/venue/fiat entitlements, actual asset route, pool control, recovery and private Realtime auth. No geoblock workaround.</td></tr>
<tr><td>Business</td><td>Disclosed enabled builder fees, separately accounted Fuel and contingent program rewards.</td><td>Actual rates/entitlements, pack definition, payment acceptance, measured costs and optional auto-hedge authority.</td></tr>
<tr><td>Where we are</td><td>Requirements and visual planning. Previous local read/share work is unapproved scratchwork.</td><td>No authenticated Squads, live-money integration, validated pool, production PWA/push or earned revenue is represented as complete.</td></tr>
</tbody></table>
<p class="fine-print">Detailed constraints, acceptance tests and evidence are in the PRD, technical plan and provider audit. The diagrams deliberately collapse API endpoints, retry loops and low-level entities so the product remains readable. No requested product area was removed to make a single crowded diagram fit.</p>
</section>
<footer class="colophon"><p>Diagram approach: cathrynlavery/diagram-design · editorial HTML + inline SVG.<br>Reference styling only—not an approved Gambo brand. System serif/sans/mono fallbacks; no external assets, scripts or network requests.</p><p>Conceptual product design—not proof of provider support, legal eligibility or secure custody.<br><a class="back-link" href="#top">Back to the product overview ↑</a></p></footer>
</main></body></html>'''

if __name__ == '__main__':
    OUT.mkdir(parents=True,exist_ok=True)
    destination=OUT/'gambo-product-suite.html'
    destination.write_text(HTML,encoding='utf-8')
    manifest=[{'id':s['id'],'number':s['number'],'title':s['title']} for s in sections]
    (OUT/'atlas-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    print(destination)
    print(f'{len(sections)} diagrams; {len(HTML):,} characters; no app files or external services touched')
