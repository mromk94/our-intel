We're moving from product ideation into product development now.

My recommendation is to treat **Our Intel as a real product build, not a prototype that gradually accumulates features.** We should establish the design language, interaction rules, data architecture and engineering standards before allowing an IDE agent to start implementing screens.

I'm going to structure this as an implementation programme containing sequential, copy-and-paste prompts.

The prompts are designed to be fed to your IDE AI one at a time. Each prompt should build on the previous work, inspect what already exists, preserve working functionality and report what has actually been completed.

# **OUR INTEL — Master implementation programme**

[Worldmonitor.app Financial Service Review (79/100 Trust Score)](https://images.openai.com/static-rsc-4/YbbZJ3XHOXQ3saVTl_ylcsKuU3cxlWMVm-lF6gO8TuEqxrmVqYjcBWx7x-Ozkzpn0oavEu7HqWGR9JgsP7ggRdCQ3UPmprLaXqLvDQBX6oWlYlIrkLvcNs52ZzNjOxEGPoX0aSZXErraeT9TcgyRTClt3bY4pLmvbxy83QUxhaE?purpose=inline)

[gridinsoft.com](https://gridinsoft.com/online-virus-scanner/url/worldmonitor-app?utm_source=chatgpt.com)

# **OUR INTEL**

**Product engineering programme · v1.0**

Global architecture

Flutter + Next.js

NestJS backend

AI-assisted intelligence

## **1. Decisions we're locking in**

| Area                    | Decision                               |
| ----------------------- | -------------------------------------- |
| Product                 | Social network + intelligence platform |
| Mobile                  | Flutter                                |
| Web                     | Next.js                                |
| Backend                 | NestJS / Node.js                       |
| Database                | PostgreSQL + PostGIS                   |
| ORM                     | Prisma, with PostGIS SQL where needed  |
| Cache                   | Redis                                  |
| Media                   | Cloudflare R2                          |
| Search                  | OpenSearch when justified              |
| Real-time               | WebSockets                             |
| AI                      | Separate Python intelligence service   |
| Initial market          | Nigeria                                |
| Geographic architecture | Global                                 |
| Initial language        | English, multilingual-ready            |
| Theme                   | Dark-first, with light mode support    |
| Design                  | Premium, modern, information-dense     |
| Feed                    | Hybrid global + personalized local     |
| Verification            | Community + AI + human review          |

## **2. Visual direction**

I recommend a design identity called **Global Intelligence Minimalism**.

It should feel like a combination of a refined social platform, a professional intelligence dashboard and a modern consumer application.

[Dark Blue Discord Style Background | AI Art Generator | Easy-Peasy.AI](https://images.openai.com/static-rsc-4/o9JyFZzREjIf0mUj43wbd_0tOUGewMiez_AZuYUnkYziyc73ROS4CYpDrSfdvGy-UBg0eGpsMyhWDDfm7Rxp7xcQlCn-lrHujwDKShByKv82VPD3Wqik0-vqDGwUttYTcqfol4vGb4GfZ5D1Ak43oYfisa4-_s87ZBiMQapaD98?purpose=inline)

**Social interface**

Dense, readable, editorial.

[Exurbia Geospatial — Enterprise Satellite Intelligence](https://images.openai.com/static-rsc-4/Je8hIR6fLYc2pZAAr9uPT56LOJHCirosa6xU1E3BSNgDfpr2QalYqJbexjw4cdxwnG8IiB_CsxkPvet7gbAm2MAAjUcOxm5zHzYMfHModz8WS0PyfzMxcVXjW-j-xXdOAVyzyi-ifvf7chOBb1dU3pE58Bpn7A3X28q2eBoHW44?purpose=inline)

**Geographic interface**

Spatial, layered, interactive.

[Browse thousands of Mobile Card UI Design images for design inspiration | Dribbble](https://images.openai.com/static-rsc-4/d8jJOO76PZ7y1_CWiU0uvhIZABW6rW2SNkJgq7SnLOXFPOb7S4_GQXp55QolIdXOWIibxefDWMn-VbL8XufZqEl9oE6ZIi9agA83-BbSeGpI1Fzr2L2gY8TNT73-5aqrjmxbkb4l88bLct8Qj9-qF8zvwmw67MqRGgktYm_xrCc?purpose=inline)

**Component language**

Clean cards, restrained depth.

[Ticaly - Sales Analytics Mobile App by Call Me Wachid for One Week Wonders on Dribbble](https://images.openai.com/static-rsc-4/34k7BWMh0cRNTM4opYd7qtGiKXTNFLQoG0nCUP22bdGaqODwxziqlNze9zCCgjpAjau4OlKU-JtqoyO0B1HktlnoQoGNgOvue50R1w_P467TSm4NGgXtilWJZ5-ufGRPnDIo15Yw6UqXEXcQXfOp67U5y3LMInSbHybkg-EPXUE?purpose=inline)

**Intelligence interface**

Clear data hierarchy.

### **Proposed design tokens**

| Token                | Proposed value |
| -------------------- | -------------- |
| Primary background   | `#090D14`      |
| Secondary background | `#111824`      |
| Elevated surface     | `#182333`      |
| Primary accent       | `#39A7FF`      |
| Secondary accent     | `#54D6C8`      |
| Primary text         | `#F4F7FB`      |
| Secondary text       | `#98A6B8`      |
| Border               | `#263447`      |
| Success              | `#36C98F`      |
| Warning              | `#F4B84A`      |
| Danger               | `#F05B68`      |

Use a restrained accent system. Blue represents navigation and information, amber represents developing or cautionary situations, red represents genuine danger, and green represents positive status.

Do not use color alone to communicate verification status.

### **Typography**

- Primary: Inter.
- Display: Inter or a compatible modern geometric sans-serif.
- Numeric data: tabular numerals.
- Headlines: semibold.
- Body: regular.
- Metadata: medium, smaller size.

### **Interaction philosophy**

- Smooth but restrained animations.
- Responsive touch feedback.
- Subtle elevation.
- Consistent rounded corners.
- Skeleton loading.
- Optimistic UI only where rollback is supported.
- Clear empty, error and offline states.
- Accessible contrast and scalable text.

# **3. Development sequence**

## **Implementation roadmap**

1. **Foundation and repository audit**

   Establish the project, tools and architecture.
2. **Design system**

   Create reusable design tokens and components.
3. **UX and navigation**

   Establish all screens and interactions.
4. **Backend and database**

   Implement the data model and API contracts.
5. **Geography engine**

   Build global location selection and resolution.
6. **Authentication and profiles**

   Establish user identity and social relationships.
7. **Intel reporting**

   Implement structured report creation and publishing.
8. **Social functionality**

   Build feeds, comments, reactions and following.
9. **Map and discovery**

   Implement geospatial intelligence and search.
10. **Verification and AI**

    Build evidence, corroboration and moderation.
11. **Admin and operations**

    Build platform management tools.
12. **Production hardening**

    Security, testing, deployment and monitoring.

**Important instruction:** Feed these prompts sequentially. Do not ask the IDE agent to execute the entire programme at once. It must finish, test and document each stage before moving on.

# **4. Sequential IDE AI prompts**

The following is the actual implementation sequence. Each prompt is a standalone instruction, but they are designed to work together.



Copy-and-paste ready

&#x20;15 implementation prompts



# OUR INTEL — MASTER DEVELOPMENT PROMPT SEQUENCE

**Product:** Our Intel\
**Product category:** Global community intelligence and social network\
**Version:** 1.0\
**Initial launch market:** Nigeria\
**Architecture:** Global-ready\
**Development rule:** Execute prompts sequentially. Never skip a phase.

---

# PROMPT 01 — PROJECT FOUNDATION AND ARCHITECTURE

You are the principal software architect and technical lead responsible for building OUR INTEL.

Our Intel is a global, community-powered intelligence platform where people can report, discover, verify, discuss and track real-world events.

It combines social networking, citizen reporting, geographic intelligence, multimedia reporting and AI-assisted information discovery.

Your first task is to establish the engineering foundation.

## A. Inspect before building

Before changing anything:

1. Inspect the existing repository.
2. Identify existing applications, frameworks, dependencies and configurations.
3. Determine whether this is a new project or an existing implementation.
4. Identify broken functionality and architectural inconsistencies.
5. Preserve working code.
6. Do not overwrite existing functionality without documenting why.
7. Produce a repository audit.

If the repository is empty, initialize the project.

## B. Technology stack

Use:

- Flutter for Android and iOS.
- Next.js for the web application.
- NestJS with Node.js for the backend.
- PostgreSQL with PostGIS for the primary database.
- Prisma ORM with raw SQL for specialized geospatial operations.
- Redis for caching, rate limiting and ephemeral state.
- Cloudflare R2 for media storage.
- WebSockets for real-time communication.
- BullMQ for background processing.
- Python for the AI intelligence service.
- Docker for local development and deployment consistency.

Use stable, mutually compatible package versions. Record exact versions in the repository.

## C. Repository structure

Establish the following logical structure:

our-intel/

- apps/mobile
- apps/web
- apps/admin
- apps/api
- services/ai-engine
- services/media-worker
- services/incident-processor
- packages/shared-types
- packages/api-contracts
- packages/design-tokens
- packages/validation-schemas
- database/migrations
- database/seeds
- database/geography
- infrastructure/docker
- infrastructure/deployment
- infrastructure/monitoring
- docs/product
- docs/architecture
- docs/api
- docs/security

You may improve this structure where technically justified, but preserve domain boundaries.

## D. Engineering standards

Establish:

- Environment configuration.
- Development, staging and production environments.
- Centralized error handling.
- Structured logging.
- Request validation.
- API versioning.
- Database migrations.
- Automated tests.
- Linting and formatting.
- Git conventions.
- Secret management.
- Health checks.

Never hardcode credentials.

Create `.env.example` files with placeholders only.

## E. Required deliverables

Produce:

1. Repository audit.
2. Architecture document.
3. Dependency manifest.
4. Environment configuration templates.
5. Initial application scaffolding.
6. Development setup instructions.
7. Architecture decision records.

Do not implement the full product yet.

**Completion criteria:** The project starts locally, the applications can communicate with the backend, database connectivity is established and the architecture is documented.

Stop and report what was completed, what was tested and what remains.

---

# PROMPT 02 — DESIGN SYSTEM AND BRAND IDENTITY

Act as the principal product designer and frontend design systems engineer for OUR INTEL.

Your assignment is to establish a complete, reusable design system before implementing individual product screens.

## A. Brand identity

Product name: OUR INTEL.

Brand proposition:

"The world, reported by the people living in it."

The design should communicate:

- Intelligence.
- Trust.
- Immediacy.
- Global connectivity.
- Community.
- Clarity.
- Professionalism.

Avoid making the product look like a military surveillance application.

This is a civilian community intelligence platform.

## B. Visual direction

Create a premium dark-first interface with a corresponding light theme.

Use the following initial dark-theme tokens:

- Background: #090D14
- Secondary background: #111824
- Elevated surface: #182333
- Primary accent: #39A7FF
- Secondary accent: #54D6C8
- Primary text: #F4F7FB
- Secondary text: #98A6B8
- Border: #263447
- Success: #36C98F
- Warning: #F4B84A
- Danger: #F05B68

Create semantic design tokens rather than scattering literal colors throughout the application.

## C. Typography

Use Inter or an equivalent high-quality typeface.

Establish a consistent scale for:

- Display headings.
- Screen titles.
- Section titles.
- Card titles.
- Body text.
- Metadata.
- Captions.
- Numeric statistics.

Support accessibility scaling.

## D. Component library

Create reusable components for:

1. Primary buttons.
2. Secondary buttons.
3. Icon buttons.
4. Input fields.
5. Search fields.
6. Dropdown selectors.
7. Location selectors.
8. Category selectors.
9. Location pills.
10. Country flag indicators.
11. Verification badges.
12. Status indicators.
13. Intel cards.
14. User profile cards.
15. Comment components.
16. Bottom navigation.
17. Top navigation.
18. Bottom sheets.
19. Modal dialogs.
20. Toast notifications.
21. Skeleton loaders.
22. Empty states.
23. Error states.
24. Confirmation dialogs.
25. Media previews.
26. Image galleries.
27. Video previews.
28. Statistics cards.
29. Map markers.
30. Filter chips.

Every component must have documented variants and interaction states.

## E. Location identity component

Create a signature location header component.

It should support:

- Country flag.
- Country name or code.
- State or region.
- City or locality.
- Optional landmark.
- Optional category badge.

Example:

🇳🇬 NIGERIA | LAGOS | ELECTION

The component should remain visually compact.

## F. Motion system

Define reusable motion tokens.

Include:

- Button press feedback.
- Navigation transitions.
- Card entrance.
- Bottom-sheet presentation.
- Loading animations.
- Live status pulse.
- Feed refresh.
- Media transitions.

Use animation only when it improves understanding or interaction.

## G. Deliverables

Create:

- Design token files.
- Typography system.
- Component library.
- Component documentation.
- Theme switching.
- Responsive layout standards.
- Accessibility standards.
- Component showcase screen.

Do not start building the entire application in this phase.

**Completion criteria:** The design system is reusable across mobile, web and admin applications, with visual consistency and documented component states.

---

# PROMPT 03 — COMPLETE UX AND SCREEN ARCHITECTURE

You are the principal UX architect for OUR INTEL.

Design the complete application experience using the established design system.

Do not simply create attractive screens. Establish the actual navigation structure, screen hierarchy, user journeys and component relationships.

## A. Primary mobile navigation

Create five primary destinations:

1. Home.
2. Map.
3. Report.
4. Shorts.
5. Profile.

The Report action should be visually prominent.

Secondary destinations:

- Search.
- Trends.
- Intel Live.
- Notifications.
- Messages.
- Collections.
- Settings.

## B. Screen inventory

Specify and implement the navigation architecture for the following screens.

### Authentication

- Welcome.
- Registration.
- Login.
- Email verification.
- Phone verification.
- Password recovery.
- Account setup.

### Main application

- Home feed.
- Following feed.
- Global feed.
- Intel map.
- Intel composer.
- Intel detail.
- Intel timeline.
- Search.
- Search results.
- Trends.
- Shorts.
- Live discovery.
- Notifications.
- Messages.
- Collections.

### User experience

- Public profile.
- Own profile.
- Edit profile.
- Followers.
- Following.
- Account settings.
- Privacy settings.
- Notification settings.
- Blocked accounts.

### Reporting

- Report description.
- Country selection.
- Administrative-area selection.
- Category selection.
- Evidence attachment.
- Location confirmation.
- Review submission.
- Submission success.

### Administration

Create a separate web admin experience.

## C. Required user journeys

Document and implement navigation for:

1. New user registration.
2. Returning user login.
3. Browsing global intelligence.
4. Browsing local intelligence.
5. Following another user.
6. Following a geographical area.
7. Creating an Intel report.
8. Attaching media.
9. Viewing an Intel report.
10. Confirming an observation.
11. Adding supporting evidence.
12. Commenting on a report.
13. Searching for an incident.
14. Filtering map reports.
15. Saving an Intel report.
16. Receiving report updates.

## D. UX rules

Every screen must include:

- Loading state.
- Empty state.
- Error state.
- Success state where relevant.
- Offline or degraded-network behavior where relevant.
- Accessibility behavior.

Avoid dead-end navigation.

Preserve user input if a submission temporarily fails.

## E. Deliverables

Produce:

- Screen inventory.
- Navigation diagrams.
- User journey diagrams.
- Screen wireframes or implementation-ready layouts.
- Component mapping.
- Interaction specifications.
- Responsive behavior specifications.

**Completion criteria:** All MVP screens have a defined purpose, navigation path, component structure and interaction behavior.

---

# PROMPT 04 — BACKEND FOUNDATION AND DATABASE ARCHITECTURE

You are the principal backend engineer for OUR INTEL.

Build the foundational NestJS backend and PostgreSQL database.

## A. Backend modules

Create:

- AuthModule.
- UsersModule.
- SocialModule.
- GeographyModule.
- IntelModule.
- CategoriesModule.
- EvidenceModule.
- VerificationModule.
- IncidentsModule.
- FeedModule.
- SearchModule.
- MapModule.
- NotificationsModule.
- CollectionsModule.
- MessagingModule.
- ModerationModule.
- AnalyticsModule.
- AdminModule.
- AIModule.

Maintain clear module boundaries.

## B. Database entities

Implement the initial schema for:

Identity:

- users
- user_profiles
- user_sessions
- user_devices
- user_preferences
- user_follows
- user_blocks
- user_mutes

Geography:

- countries
- administrative_areas
- localities
- landmarks
- geographic_aliases
- geographic_boundaries

Intel:

- intel_reports
- intel_categories
- intel_subcategories
- intel_media
- intel_evidence
- intel_updates
- intel_confirmations
- intel_revisions
- intel_tags

Incidents:

- incidents
- incident_reports
- incident_updates
- incident_locations

Social:

- comments
- reactions
- bookmarks
- collections
- collection_items

Trust and safety:

- verification_reviews
- verification_decisions
- moderation_cases
- moderation_actions
- content_reports
- audit_logs

## C. Intel report fields

Include:

- UUID.
- Public reference.
- Author.
- Report type.
- Category.
- Subcategory.
- Title.
- Description.
- Country.
- Administrative area.
- Locality.
- Landmark.
- Public location geometry.
- Restricted location geometry.
- Event occurrence timestamp.
- Publication timestamp.
- Verification status.
- Incident status.
- Visibility.
- Anonymous-display setting.
- Language.
- Created and updated timestamps.
- Deletion metadata.

Separate public location information from restricted location information.

## D. Data integrity

Implement:

- Foreign keys.
- Appropriate unique constraints.
- Database indexes.
- PostGIS indexes.
- Validation enums.
- Referential integrity.
- Migration history.
- Soft deletion where appropriate.
- Revision history.
- Transactional outbox.

All timestamps should be stored in UTC.

## E. API foundation

Implement:

- Global validation.
- Authentication guards.
- Authorization policies.
- Standard response envelopes.
- Pagination.
- Error handling.
- API documentation through OpenAPI.

Use cursor pagination for high-volume feeds.

## F. Deliverables

Produce actual migrations, schema, modules, API documentation and automated tests.

Do not create placeholder database operations that merely return fake success responses.

**Completion criteria:** A fresh database can be migrated successfully and core backend modules can be tested independently.

---

# PROMPT 05 — GLOBAL GEOGRAPHY ENGINE

Build the global geographic intelligence subsystem.

This is a foundational feature. Do not design it around Nigerian administrative structures alone.

## A. Global geography

Support:

- All 195 commonly recognized sovereign states.
- Additional territories and dependencies.
- ISO 3166-1 country codes.
- ISO 3166-2 subdivision codes where available.
- Variable administrative hierarchy.
- Alternative locality names.
- Multiple languages.
- Geographic boundaries.
- Timezones.
- Landmarks.
- Optional street-level resolution.

Do not assume every country has states, LGAs or counties.

Use flexible parent-child administrative relationships.

## B. Geographic data sources

Investigate suitable datasets and providers, including:

- GeoNames.
- OpenStreetMap.
- Authoritative national administrative datasets.
- Suitable geocoding providers.

Respect dataset licensing, attribution and API usage restrictions.

Create an import pipeline rather than hardcoding countries and localities into application code.

## C. Location selection experience

Build a progressive selector:

1. Country.
2. First administrative level.
3. Second administrative level, where applicable.
4. City/locality.
5. Landmark, optional.
6. Street/address, optional.
7. GPS coordinates, optional.

Users must be able to search instead of manually navigating long lists.

Support alternative spellings and aliases.

## D. Location resolution

Create a service that can resolve location text into normalized geographic records.

Example:

"Lekki Phase One, Lagos"

Should be resolvable into a suitable hierarchy of:

Nigeria → Lagos State → Eti-Osa → Lekki Phase 1.

Ambiguous locations must produce multiple candidates rather than silently selecting an incorrect one.

## E. Location privacy

Implement separate public and restricted precision.

Do not require users to publish their exact GPS position.

The publishing requirement is a country and meaningful area.

## F. Deliverables

- Geography database.
- Import scripts.
- API endpoints.
- Searchable selector.
- Location resolver.
- PostGIS queries.
- Geographic tests.
- Documentation of source licensing.

**Completion criteria:** A user can select locations in different countries using the correct administrative hierarchy without country-specific hardcoding.

---

# PROMPT 06 — AUTHENTICATION AND USER PROFILES

Build the complete identity and social foundation.

## A. Authentication

Implement:

- Registration.
- Login.
- Logout.
- Email verification.
- Optional phone verification.
- Secure password recovery.
- Refresh-token rotation.
- Session revocation.
- Device management.

Use secure password hashing and appropriate account lockout/rate-limiting controls.

## B. User profile

Fields:

- Username.
- Display name.
- Profile picture.
- Biography.
- Country.
- General location.
- Join date.
- Account verification indicators.
- Privacy settings.

Do not publicly expose sensitive registration information.

## C. Social functionality

Implement:

- Follow.
- Unfollow.
- Followers.
- Following.
- Search users.
- Block.
- Mute.
- Profile visibility settings.

Prevent duplicate follow relationships.

## D. User reputation foundation

Create the data model for future reputation scoring.

Track:

- Original reports.
- Evidence contributions.
- Corroborated reports.
- Verified contributions.
- Corrections.
- Moderation history.

Do not initially convert these into an arbitrary public popularity score.

## E. UI

Build registration, login, onboarding, profiles, profile editing, followers and following screens.

## F. Deliverables

Working authentication, profiles, social relationships, backend tests and mobile/web integration.

**Completion criteria:** A real user can register, authenticate, edit a profile and establish social connections.

---

# PROMPT 07 — INTEL REPORTING AND COMPOSER

This is one of the most important implementation phases.

Build the complete structured Intel publishing system.

## A. Intel object

Support:

- OBSERVATION.
- INCIDENT.
- ANNOUNCEMENT.
- INTELLIGENCE.
- REQUEST.

These are report types, not categories.

## B. Categories

Create a hierarchical taxonomy.

Primary categories:

1. Elections.
2. Security.
3. Emergency.
4. Weather.
5. Infrastructure.
6. Traffic.
7. Public Activity.
8. Government.
9. Business.
10. Community.
11. Environment.
12. General.

Each category should have manageable subcategories.

Allow administrators to add, edit, deactivate and reorganize categories without requiring a mobile application update.

## C. Composer workflow

Implement:

1. Description.
2. Country selection.
3. Administrative-area selection.
4. Locality selection.
5. Optional landmark.
6. Optional street/address.
7. Optional coordinates.
8. Category and subcategory.
9. Report type.
10. Media attachments.
11. Event timestamp.
12. Anonymous public display option.
13. Review and publish.

Location and category must be validated before publication.

## D. Media

Support:

- Images.
- Short videos.
- Audio evidence.

Use direct-to-object-storage uploads with signed URLs.

Validate media type, size and file integrity.

Do not allow executable or malicious files to be uploaded as ordinary media.

Generate thumbnails and compressed variants.

Preserve originals where appropriate.

## E. Report lifecycle

Implement:

- Draft.
- Published.
- Updated.
- Corrected.
- Retracted.
- Removed where policy requires.

Maintain revisions and audit history.

## F. User experience

The composer must feel like a modern social posting experience, not a government form.

Use progressive disclosure and preserve unfinished drafts.

## G. Deliverables

A fully functional composer connected to the actual API and database.

Test publication, validation failures, retries, media upload, editing and revision history.

---

# PROMPT 08 — SOCIAL FEED AND INTERACTIONS

Build the primary social experience.

## A. Feed modes

Create:

1. For You.
2. Following.
3. Global.

For You must combine local relevance, global importance, freshness, followed interests and credibility signals.

Following must prioritize followed accounts and selected followed subjects.

Global should allow users to discover reports from around the world.

Provide chronological sorting options.

## B. Intel cards

Each card must display:

- Country flag.
- Country.
- Region or locality.
- Category.
- Author.
- Relative timestamp.
- Description.
- Media preview.
- Verification status.
- Incident status.
- Confirmation count.
- Update count.
- Comments.
- Reactions.

Use a visually distinctive location header.

## C. Social interactions

Implement:

- Comments.
- Replies.
- Reactions.
- Reposts.
- Bookmarks.
- Share links.
- Follow author.
- Report content.

Separate ordinary reactions from evidence-based confirmation.

## D. Feed engineering

Implement:

- Cursor pagination.
- Deduplication.
- Ranking service.
- Feed caching.
- Refresh.
- Pull-to-refresh.
- Optimistic interaction handling with rollback.
- Content visibility enforcement.

Do not use fake feed records in production.

Seed development environments separately.

## E. Deliverables

Fully functional mobile and web feeds with integrated interactions, tests and pagination.

---

# PROMPT 09 — INTEL MAP AND LOCATION INTELLIGENCE

Build the geographic discovery experience.

## A. Map implementation

Use MapLibre with a suitable tile and geocoding provider.

Do not invent map-provider endpoints.

Document provider selection, costs, licensing and attribution.

## B. Map features

Implement:

- Country-wide view.
- State and regional views.
- City views.
- Intel markers.
- Marker clustering.
- Geographic density visualization.
- Category filters.
- Time filters.
- Verification filters.
- Incident status filters.
- Marker detail previews.
- Full Intel navigation.

## C. Marker appearance

Markers should visually communicate category and status.

Use consistent icons and a restrained color system.

Avoid rendering hundreds of individual markers at once.

Use server-side spatial queries and clustering where appropriate.

## D. Geographic subscriptions

Allow users to follow:

- Countries.
- States.
- Regions.
- Cities.
- Localities.
- Selected areas.

## E. Intel hotspots

Create aggregated density calculations.

Do not label a geographical hotspot as a verified emergency simply because it contains many submissions.

Distinguish report volume from confirmed incident severity.

## F. Deliverables

Functional interactive maps on mobile and web, with spatial API integration and tested filters.

---

# PROMPT 10 — VERIFICATION AND EVIDENCE SYSTEM

Build the verification engine.

Do not use likes or repeated button presses as proof.

## A. Verification statuses

Implement:

- UNVERIFIED.
- CORROBORATED.
- VERIFIED.
- DISPUTED.
- FALSE_OR_RETRACTED.

## B. Incident statuses

Independently implement:

- UNKNOWN.
- DEVELOPING.
- ACTIVE.
- RESOLVED.
- CLOSED.

Never merge these two status dimensions.

## C. Confirmation types

Support:

- Firsthand eyewitness.
- Independent observer.
- Supporting evidence.
- Secondhand information.
- Conflicting account.

Require authenticated users for evidence-based contributions.

Apply rate limits and abuse prevention.

## D. Evidence management

Track:

- Original file.
- Hash.
- Submission timestamp.
- Contributor reference.
- Media-processing history.
- Related Intel.
- Review history.
- Evidence disposition.

Preserve provenance.

## E. AI assistance

Create interfaces for:

- Duplicate detection.
- Text classification.
- Evidence comparison.
- Suspicious-content detection.
- Location consistency checks.

AI may suggest, prioritize and identify inconsistencies.

It must not automatically declare sensitive political allegations true or false.

## F. Human review

Create escalation workflows for:

- Elections.
- Security.
- Violence.
- High-impact emergencies.
- Disputed evidence.
- Privacy violations.

## G. Transparency

Display why a report has a particular status in understandable language.

Allow corrections and appeals.

## H. Deliverables

A functioning evidence and verification subsystem with tests for duplicate confirmations, conflicts, reviewer permissions and audit history.

---

# PROMPT 11 — SEARCH, TRENDS AND INTEL PULSE

Build the discovery and intelligence analytics systems.

## A. Search

Support searches by:

- Keywords.
- Usernames.
- Country.
- State or region.
- City.
- Category.
- Subcategory.
- Date range.
- Verification status.
- Incident status.

Support location-aware natural-language search.

Examples:

"Flooding in Lagos today."

"Election reports in Kano."

"Road disruptions around Lekki."

## B. Trends

Create trending intelligence based on:

- Report frequency.
- Geographic concentration.
- Recency.
- Independent contributions.
- Evidence quality.
- Topic momentum.

Avoid allowing coordinated spam to artificially create trends.

## C. Intel Pulse

Create an area intelligence summary.

It should show:

- Total reports.
- Active incidents.
- Corroborated reports.
- Verified reports.
- Developing situations.
- Category distribution.
- Recent changes.

Support hierarchical drill-down.

Country → State → City → Locality.

## D. AI summaries

Generate summaries from actual retrieved reports.

Every summary must include:

- Generation timestamp.
- Data freshness.
- Relevant source references.
- Unverified versus verified distinctions.
- Limitations where information is incomplete.

Never invent events or figures.

## E. Deliverables

Functional search, trend discovery and Intel Pulse backed by actual data.

---

# PROMPT 12 — NOTIFICATIONS AND REAL-TIME SYSTEM

Build the notification and real-time infrastructure.

## A. Notifications

Support:

- New follower.
- Comment.
- Reply.
- Reaction.
- Repost.
- Intel update.
- Verification change.
- Followed location alert.
- Followed topic alert.
- Incident resolution.

## B. Location notifications

Allow configurable location subscriptions.

Users must control:

- Which areas they follow.
- Which categories they receive.
- Notification frequency.
- Quiet hours.
- Emergency alert preferences.

Do not send every local report as a push notification.

## C. WebSockets

Implement authenticated, permission-aware subscriptions.

Namespaces:

- Feed.
- Intel.
- Notifications.
- Messaging.
- Live.

## D. Reliability

Implement:

- Event IDs.
- Retry handling.
- Deduplication.
- Reconnection.
- Delivery acknowledgement where needed.
- Transactional outbox.
- Queue monitoring.

## E. Deliverables

Working in-app notifications, push notifications and real-time report updates.

---

# PROMPT 13 — ADMIN DASHBOARD AND TRUST & SAFETY

Build the administrative application.

Use Next.js and the shared design system.

## A. Admin dashboard

Create:

- Overview.
- Users.
- Intel reports.
- Verification queue.
- Moderation queue.
- Incidents.
- Media.
- Geographic data.
- Categories.
- Analytics.
- Notifications.
- Security logs.
- Configuration.

## B. Role-based permissions

Create:

- Super Administrator.
- Platform Administrator.
- Trust & Safety Lead.
- Moderator.
- Verification Reviewer.
- Geographic Administrator.
- Support Agent.
- Read-only Analyst.

Enforce permissions on the backend, not merely in the interface.

## C. Moderation

Support:

- Content review.
- User reports.
- Escalation.
- Removal.
- Restricted visibility.
- Account restrictions.
- Appeals.
- Reinstatement.

## D. Sensitive information

Create stricter controls for:

- Anonymous reports.
- Exact coordinates.
- Election-related submissions.
- Crime victims.
- Personal identifying information.
- Restricted evidence.

Require justification and audit logging for privileged access.

## E. Deliverables

A working admin dashboard with real backend integrations, access controls and audit logs.

---

# PROMPT 14 — SECURITY, PERFORMANCE AND PRODUCTION READINESS

Act as the security architect and senior reliability engineer.

Audit the entire Our Intel platform.

## A. Security

Review:

- Authentication.
- Authorization.
- Session security.
- Token rotation.
- SQL injection.
- XSS.
- CSRF.
- SSRF.
- File uploads.
- API abuse.
- Rate limiting.
- Privileged access.
- Sensitive location exposure.
- Data leakage.
- Secrets management.

## B. Privacy

Ensure:

- Data minimization.
- Consent-based location access.
- Public/private location separation.
- Anonymous-display protection.
- Account deletion.
- Appropriate data retention.
- User data export.
- Auditability.

## C. Performance

Test:

- Feed pagination.
- Geographic queries.
- Search.
- Media uploads.
- Concurrent submissions.
- WebSocket connections.
- Background jobs.
- Database indexing.

## D. Reliability

Implement:

- Database backups.
- Restore testing.
- Health checks.
- Monitoring.
- Error reporting.
- Queue failure handling.
- Dead-letter processing.
- Deployment rollback.

## E. Targets

Use initial production targets:

- API reads p95 under 300 ms.
- API writes p95 under 500 ms.
- Real-time events p95 under 2 seconds.
- Monthly availability target of 99.9%.

Measure actual results and document exceptions.

## F. Compliance

Conduct an applicable legal and privacy review for Nigeria and other intended markets.

Do not assume a single legal policy applies worldwide.

## G. Deliverables

Security assessment, performance results, remediation list, automated tests, deployment documentation and production-readiness report.

Do not claim production readiness while critical vulnerabilities or untested recovery procedures remain.

---

# PROMPT 15 — FINAL INTEGRATION AND RELEASE

You are the principal engineer responsible for coordinating the final Our Intel release.

Your task is to integrate all completed modules into one coherent, production-capable MVP.

## A. Integration

Validate:

- Authentication across applications.
- Shared design consistency.
- API contract compatibility.
- Database integrity.
- Geographic data integrity.
- Intel publication.
- Media upload.
- Feed distribution.
- Search.
- Maps.
- Comments.
- Confirmations.
- Verification statuses.
- Notifications.
- Moderation.
- Admin permissions.

## B. End-to-end testing

Run complete journeys:

1. Register a new account.
2. Verify the account.
3. Create a profile.
4. Select a country and area.
5. Submit an Intel report.
6. Attach media.
7. Publish the report.
8. Find it in the feed.
9. Find it on the map.
10. Open its details.
11. Confirm the observation with another account.
12. Add evidence.
13. Receive an update.
14. Moderate a disputed report.
15. Verify the final status.
16. Test deletion and appeal workflows.

## C. Release engineering

Prepare:

- Android release build.
- iOS release build.
- Web production build.
- Admin production build.
- Database migration plan.
- Infrastructure deployment.
- Environment documentation.
- Monitoring.
- Backup strategy.
- Rollback procedure.

## D. Release report

Produce:

1. Completed feature inventory.
2. Known limitations.
3. Test results.
4. Security results.
5. Performance results.
6. Deployment instructions.
7. Outstanding risks.
8. Release recommendation.

Do not claim a feature works unless it has been implemented and tested.

The MVP should be released only after critical user journeys work end to end.

**Final objective:** Deliver a coherent, functioning OUR INTEL community intelligence platform, not a collection of disconnected demonstration screens.

# **5. Post-MVP expansion prompts**

The first 15 prompts establish the core platform. These next prompts build the remaining features from the original vision.

I recommend executing them after the core MVP has passed its integration tests.

# OUR INTEL — ADVANCED FEATURE EXPANSION

These prompts extend the core platform. They must reuse the existing authentication, Intel, media, geography, moderation and notification infrastructure.

Do not create parallel or duplicate systems.

---

# PROMPT 16 — INTEL SHORTS

Build the short-form vertical video experience called INTEL SHORTS.

The experience should feel familiar to users of modern short-video applications while remaining purpose-built for community intelligence.

## A. Video feed

Implement:

- Full-screen vertical video.
- Maximum video duration of 60 seconds.
- Swipe navigation.
- Autoplay when visible.
- Pause and resume.
- Mute and unmute.
- Captions.
- Creator information.
- Country and location tags.
- Category tags.
- Verification indicators.
- Comments.
- Sharing.
- Bookmarks.
- Linked Intel Reports.

## B. Video publishing

Users must be able to:

1. Select or record a video.
2. Preview the video.
3. Trim the video.
4. Add a description.
5. Select country and geographical area.
6. Select category.
7. Link an existing Intel Report or create a new one.
8. Publish.

Apply media validation and upload limits.

## C. Video processing

Use asynchronous video processing.

Generate:

- Mobile-friendly renditions.
- Thumbnails.
- Appropriate streaming formats.
- Metadata.
- Processing status.

Use adaptive bitrate streaming where the chosen infrastructure supports it.

## D. Discovery

Create recommendation logic based on:

- Followed creators.
- Followed locations.
- User-selected categories.
- Geographic relevance.
- Freshness.
- Evidence quality.

Do not rank sensational or unverified content solely by engagement.

## E. Safety

Implement:

- Video reporting.
- Moderation.
- Privacy controls.
- Copyright reporting.
- Dangerous content restrictions.
- Sensitive location protections.

## F. Deliverables

A complete vertical video publishing and viewing experience integrated with the Intel network.

---

# PROMPT 17 — INTEL LIVE

Build the real-time broadcasting system called INTEL LIVE.

Users should be able to broadcast developing events from their locations.

## A. Live discovery

Create:

- Live broadcasts feed.
- Geographic live map.
- Category filtering.
- Location filtering.
- Search.
- Viewer counts.
- Creator profiles.
- Broadcast status.

## B. Starting a broadcast

The user must be able to:

1. Select Go Live.
2. Grant camera and microphone permissions.
3. Enter a broadcast title.
4. Select category.
5. Select country and general area.
6. Choose location-sharing precision.
7. Review privacy settings.
8. Start broadcasting.

Do not make exact GPS disclosure mandatory.

## C. Broadcast capabilities

Support:

- Live video.
- Audio.
- Viewer interactions.
- Comments.
- Questions.
- Linked Intel Reports.
- Broadcast moderation.
- Ending a broadcast.
- Replay where permitted.

## D. Infrastructure

Integrate a suitable managed real-time video provider.

Evaluate:

- LiveKit.
- Agora.
- Cloudflare Stream.
- Other suitable managed providers.

Compare costs, recording, geographic availability, mobile compatibility and scaling requirements before selecting one.

Do not build a custom media transport protocol.

## E. Broadcast safety

Implement:

- Report broadcast.
- Moderator intervention.
- Emergency termination.
- Location privacy.
- Sensitive-person protection.
- Recording controls.
- Access controls for sensitive broadcasts.

## F. Deliverables

Functional live broadcasting, live discovery, replay handling and moderation.

---

# PROMPT 18 — OUR INTEL AI

Build the intelligent assistant and AI processing ecosystem.

The AI system must use real platform data and respect user permissions.

## A. AI capabilities

Implement:

1. Category classification.
2. Subcategory suggestions.
3. Geographic entity resolution.
4. Duplicate report detection.
5. Incident clustering.
6. Language translation.
7. Report summarization.
8. Search assistance.
9. Moderation assistance.
10. Evidence inconsistency detection.

## B. Intel AI assistant

Build a conversational interface.

Example queries:

- What's happening in Lagos?
- Summarize today's reports in Abuja.
- Show me flooding incidents around Lekki.
- What election developments have been reported in Kano?
- What are the latest updates on this incident?
- Which reports are disputed?

## C. Answer construction

Every AI-generated response must:

- Use retrieved platform data.
- Cite relevant Intel IDs.
- Show timestamps.
- Distinguish verified from unverified information.
- Explain uncertainty.
- Avoid invented details.
- Respect access permissions.

## D. Geographic intelligence

Enable hierarchical intelligence queries:

Country → State → City → Locality.

## E. Model architecture

Create an abstraction layer so the AI provider can be changed without rebuilding application logic.

Use asynchronous AI processing for non-interactive tasks.

Do not send sensitive user information or restricted coordinates to third-party models without appropriate privacy controls and authorization.

## F. Deliverables

AI service, API integration, assistant interface, retrieval layer, evaluation tests and safety controls.

---

# PROMPT 19 — OUR INTEL PRO AND INTELLIGENCE API

Build the professional intelligence products.

These are separate commercial capabilities built on top of the existing public intelligence network.

## A. Institutional accounts

Support organization profiles for:

- Newsrooms.
- NGOs.
- Research institutions.
- Businesses.
- Logistics companies.
- Humanitarian organizations.
- Public-interest organizations.

Provide organization verification and role management.

## B. Professional dashboard

Create:

- Geographic intelligence overview.
- Incident monitoring.
- Saved locations.
- Category monitoring.
- Custom filters.
- Historical reports.
- Aggregated statistics.
- Export capabilities.
- Team collaboration.

## C. Intelligence API

Design permission-controlled endpoints for:

- Public Intel discovery.
- Aggregated geographic summaries.
- Incident updates.
- Category statistics.
- Historical intelligence.

Implement:

- API keys.
- Organization access.
- Usage limits.
- Rate limiting.
- Billing integration.
- Access logs.
- Revocation.

## D. Privacy and commercial controls

Never expose private contributor identities, restricted coordinates or sensitive raw evidence through commercial subscriptions.

Provide aggregated and appropriately anonymized intelligence.

Do not sell individual eyewitness information.

## E. Deliverables

Institutional dashboard, API documentation, access management, analytics and commercial configuration.

# **6. Additional engineering instructions**

These are important because coding agents sometimes create something that looks finished but is not actually connected.

Use this additional instruction at the end of every implementation prompt if your IDE agent tends to improvise:

## NON-NEGOTIABLE ENGINEERING RULES

1. Do not build decorative interfaces that pretend to be functional.
2. Do not use hardcoded mock data in production.
3. Development seed data must be isolated from production.
4. Do not duplicate existing services or database models.
5. Do not silently change existing API contracts.
6. Do not remove working functionality to simplify implementation.
7. Do not bypass authentication or authorization to make features work.
8. Do not expose private location information in public APIs.
9. Do not treat AI-generated classifications as verified facts.
10. Do not use engagement as a substitute for credibility.
11. Do not suppress errors. Handle and report them.
12. Do not leave dead buttons or unfinished navigation.
13. Do not declare a task complete without testing it.
14. Do not introduce unnecessary dependencies.
15. Document architectural decisions.
16. Use migrations for database changes.
17. Maintain backward compatibility where practical.
18. Test mobile, web and API integration.
19. Optimize for low-bandwidth mobile networks.
20. Preserve user drafts and recoverable work after network interruptions.

At the end of every task, provide:

- Files created.
- Files modified.
- Database changes.
- API changes.
- Dependencies added.
- Tests executed.
- Test results.
- Known issues.
- Remaining work.

Never claim that an integration is working merely because its interface exists.

# **7. How to execute this programme successfully**

I recommend the following execution discipline.

### **Rule 1: One prompt at a time**

Don't paste all 19 prompts into the IDE agent simultaneously.

Complete a phase, inspect the output, test it and then continue.

### **Rule 2: Maintain a project memory document**

Create a permanent file:

`docs/OUR_INTEL_MASTER_CONTEXT.md`

It should contain:

- Product vision.
- Architecture decisions.
- Design system.
- Database conventions.
- API conventions.
- Completed modules.
- Outstanding tasks.
- Known bugs.
- Development status.

Tell the IDE agent to read this file before every new prompt.

### **Rule 3: Maintain a working application**

At every major milestone, run the mobile application, web application and backend together.

Don't wait until the end to discover that the interfaces and APIs don't communicate.

### **Rule 4: Separate the MVP from expansion**

Build first

**Core MVP**

Prompts 01–15.

A working social intelligence network with structured reporting, geographic discovery, community verification and administration.

Build next

**Advanced platform**

Prompts 16–19.

Shorts, Live, AI assistant and professional intelligence infrastructure.

### **Rule 5: Don't compromise on security**

Particularly for election reporting, anonymous contributions, live broadcasts and precise geographical information.

These are architectural concerns, not features to patch in after launch.

# **8. My final product recommendation**

There is one feature I would prioritize immediately after the first usable release: **location subscriptions**.

Imagine someone in Lagos opening Our Intel every morning and seeing what's happening around their selected areas.

They don't need to be interested in national politics. They might simply want to know about flooding, traffic, power outages and local developments.

That creates everyday utility, which gives the platform a reason to retain users outside election periods.

I'd also make the Intel Map and Intel Feed equally important. Don't bury the map as a secondary feature.

## **What the finished product should feel like**

[Gigi Activity Feed by Dario Ferrando on Dribbble](https://images.openai.com/static-rsc-4/54yME6cE4Y8-_7BCtyUchPSMYfwXHCe78708tL21_Fg4-pplfHkqKIBmIFhHH_m8j5HbGvjeQRKVjcU6uMfwXMPnWtWr_wRQ9PiO8Koelh7fzuv2Ko4W3YzxFs9UmFXPF9PDRyUBrIfy3selG_1MkwGz8pbp6LndOFnUSA9YaY0?purpose=inline)

[Esri Public Safety Webinar Series | Learn GIS Best Practices](https://images.openai.com/static-rsc-4/0LRmikUYSGg2VURhdrX5PGBKOkY2LdeUxV3QdP6f7J0fddzZUAxILtMbtkkxhz1In474Mkh8AxEXnPpEwD0gQbJWtjDnAlYtQM7blGnPkTrhU7PRpDdLO9simc-zzDyMqNMLknVbt3Vlgb6HwS3IGXwV90zKLZtl3O5Bx4Mpmc8?purpose=inline)

[Citizenアプリが目指す「治安維持の民主化」と「犯罪対策の共助」 | 【公式】スペクティ（株式会社Spectee）](https://images.openai.com/static-rsc-4/86n1O3mNiEGJJBrZATPgSj1XKtV8MEISHHMdJ6Bz9Fw5StkMK--9Kwxpxzk3v46nZ-gjQyAoRp7j3zZZmA_JJfTNz7-HWUPKmnQaJUoaB-HSmpor4dS5dE06_x9dBXKFD9jg8etn7oi4o2lT8tJqaHqSZsKHpBWM9WxE3LpZT-U?purpose=inline)

[Executive Protection Software & Operations | AdvanceWork](https://images.openai.com/static-rsc-4/xzUUHgWaOMqCU_gf3rgTANNriWGGjdjClDYFI3ZmuI3IeHKUNkKkpoZArOwkyEPhSRwqdAzJBBpDOTPnNqjQxY8CDGwWeVFWwQwg34hbCoXVwTSlczELnR1k8-lT6KPVCaygsGyZfd_2Rb7Db4N7csy9EcEbvR5HN9e41re6s88?purpose=inline)

15

A person should be able to open Our Intel and immediately understand:

- What's happening around me?
- What's happening in my country?
- What's happening around the world?
- Which reports are credible?
- Where can I contribute useful information?

That is the experience we're building.

**My recommended starting point is Prompt 01, followed by Prompt 02.** Don't start implementing the feed until the foundation and design system are established.

The ambition should be to build a platform that Nigerians can adopt for the 2027 elections, but that can eventually become a global intelligence network used every day.

**OUR INTEL — The world, reported by the people living in it.**&#x20;