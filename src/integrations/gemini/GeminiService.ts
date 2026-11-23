import axios from 'axios';
import crypto from 'crypto';
import { ENV } from '../../config/env';
import { CardInterpretation } from '../../models/CardInterpretation';
import { IAstronomicalPlacement } from '../../types';

export interface EnergyCodeData {
  title: string;
  titleHindi?: string;
  cosmicVector: string;
  bijaTrigger: string;
  affirmation: string;
  affirmationHindi?: string;
  powerColor: string;
}

export interface HindiInterpretationData {
  title?: string;
  superpower?: string;
  challenges?: string;
  shadowSelf?: string;
  soulPurpose?: string;
  affirmation?: string;
  deeperExplanation?: string;
  reflectionPrompt?: string;
  dharmaConnection?: string;
  practicalAction?: string;
  synergy?: string;
}

export interface CardInterpretationOutput {
  sovereignAvatarPhrase?: string;
  deeperExplanation: string;
  reflectionPrompt: string;
  dharmaConnection: string;
  practicalAction: string;
  isAiGenerated: boolean;
  demographicLens?: string;
  superpower?: string;
  challenges?: string;
  shadowSelf?: string;
  soulPurpose?: string;
  energyCode?: EnergyCodeData;
  synergy?: string;
  hindiInterpretation?: HindiInterpretationData;
}

export interface DemographicContext {
  age?: number;
  lifeStage: 'Toddler' | 'Child' | 'Adult Men' | 'Adult Women' | 'Adult (Integrated)' | 'General';
  lensDescription: string;
  gender?: string;
}

/**
 * Computes life-stage persona exactly as defined in PDF Specification Part II Section 4:
 * - Toddlers: 0–4 years (Somatic pacing, sensory safety, physiological nervous system regulation)
 * - Children: 5–17 years (Learning styles, talent germination, cognitive focus, emotional boundary development)
 * - Adult Men: 18+ years (Sovereign posture, alignment of purpose, sustainable wealth, career & Dharma lens)
 * - Adult Women: 18+ years (Cyclical balance, intuitive power, regenerative abundance, career & Sovereignty lens)
 * - Adult (Integrated): Other/Non-binary/unspecified
 */
export function computeDemographicContext(dateOfBirth?: string, gender?: string): DemographicContext {
  if (!dateOfBirth) {
    return {
      lifeStage: 'General',
      lensDescription: 'Sovereign personal alignment, conscious agency, and dharma realization.',
      gender,
    };
  }

  const birthDate = new Date(dateOfBirth);
  if (isNaN(birthDate.getTime())) {
    return {
      lifeStage: 'General',
      lensDescription: 'Sovereign personal alignment, conscious agency, and dharma realization.',
      gender,
    };
  }

  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const m = today.getMonth() - birthDate.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
    age--;
  }

  const normalizedGender = (gender || '').trim().toLowerCase();

  // 1. Toddlers: 0–4 years
  if (age >= 0 && age <= 4) {
    return {
      age,
      lifeStage: 'Toddler',
      lensDescription: 'Somatic pacing, sensory safety, physical nervous system regulation, and innate elemental temperament.',
      gender,
    };
  }

  // 2. Children: 5–17 years
  if (age >= 5 && age <= 17) {
    return {
      age,
      lifeStage: 'Child',
      lensDescription: 'Learning styles, talent germination, cognitive focus, emotional boundary development, and intrinsic motivation.',
      gender,
    };
  }

  // 3. Adults: 18+ years
  if (normalizedGender === 'male') {
    return {
      age,
      lifeStage: 'Adult Men',
      lensDescription: 'Sovereign posture, alignment of purpose, sustainable wealth generation, emotional integration, and focused duty (Career & Dharma lens).',
      gender,
    };
  }

  if (normalizedGender === 'female') {
    return {
      age,
      lifeStage: 'Adult Women',
      lensDescription: 'Cyclical balance, intuitive power, regenerative abundance, structural leadership, and sovereign boundary protection (Career & Sovereignty lens).',
      gender,
    };
  }

  return {
    age,
    lifeStage: 'Adult (Integrated)',
    lensDescription: 'Integrated balance of purpose, conscious agency, emotional clarity, and sovereign boundary protection.',
    gender,
  };
}

function getOrdinalHouse(h: number | null | undefined): string {
  if (!h) return 'the Ascendant';
  const suffixes = ['th', 'st', 'nd', 'rd', 'th', 'th', 'th', 'th', 'th', 'th'];
  const v = h % 100;
  const suffix = v >= 11 && v <= 13 ? 'th' : suffixes[h % 10] || 'th';
  return `${h}${suffix} House`;
}

export class GeminiService {
  private apiKey: string;
  private model: string;
  private fallbackModel: string;
  private baseUrl: string;

  constructor(apiKey?: string, model?: string) {
    this.apiKey = (apiKey !== undefined ? apiKey : (ENV.GEMINI_API_KEY || '')).trim();
    this.model = model || ENV.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    this.fallbackModel = this.model === 'gemini-3.5-flash-lite' ? 'gemini-3.5-flash' : 'gemini-3.5-flash-lite';
    this.baseUrl = 'https://generativelanguage.googleapis.com/v1beta';
  }

  /**
   * Log safe, actionable Gemini API errors without exposing API keys or secrets
   */
  private logGeminiError(action: string, error: any, targetModel: string): void {
    const status = error.response?.status;
    const statusText = error.response?.statusText;
    const apiMessage = error.response?.data?.error?.message;
    const code = error.code || error.message;
    console.warn(
      `⚠️ Gemini API [${action}] failed (model: ${targetModel}, HTTP ${status ?? 'N/A'}${statusText ? ' ' + statusText : ''}): ${apiMessage || code}`
    );
  }

  /**
   * Safely strip markdown code blocks and parse JSON
   */
  private cleanAndParseJson<T>(rawText: string | null | undefined): T | null {
    if (!rawText) return null;
    const sanitized = rawText
      .replace(/```(?:json)?/gi, '')
      .replace(/```/g, '')
      .trim();
    try {
      return JSON.parse(sanitized) as T;
    } catch {
      return null;
    }
  }

  /**
   * Send generateContent request to Gemini API with official x-goog-api-key header auth
   */
  private async executeGenerateContent(
    prompt: string,
    temperature: number = 0.65,
    timeoutMs: number = 12000
  ): Promise<string | null> {
    const modelsToAttempt = [this.model];
    if (this.fallbackModel && this.fallbackModel !== this.model) {
      modelsToAttempt.push(this.fallbackModel);
    }

    let lastError: any = null;

    for (const candidateModel of modelsToAttempt) {
      try {
        const endpoint = `${this.baseUrl}/models/${candidateModel}:generateContent`;
        const res = await axios.post(
          endpoint,
          {
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: 'application/json',
              temperature,
            },
          },
          {
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': this.apiKey,
            },
            timeout: timeoutMs,
          }
        );

        const text = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          return text;
        }
      } catch (err: any) {
        lastError = err;
        this.logGeminiError('executeGenerateContent', err, candidateModel);
      }
    }

    if (lastError) {
      throw lastError;
    }
    return null;
  }

  /**
   * Create deterministic cache hash from cardKey, astronomical parameters and demographic persona
   */
  public generateCacheHash(
    cardKey: string,
    placement: IAstronomicalPlacement,
    userName: string,
    demographic?: DemographicContext
  ): string {
    const stage = demographic?.lifeStage || 'General';
    const raw = `${cardKey}_${placement.sign}_${placement.house}_${placement.nak}_${placement.deg}_${userName}_${stage}`;
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  /**
   * Generate or retrieve cached deep interpretation for a specific card
   */
  public async getCardInterpretation(
    cardKey: string,
    cardTitle: string,
    cardTheme: string,
    placement: IAstronomicalPlacement,
    userName: string,
    userId?: string,
    demographicInput?: { dateOfBirth?: string; gender?: string; demographicContext?: DemographicContext }
  ): Promise<CardInterpretationOutput> {
    const demographic =
      demographicInput?.demographicContext ||
      computeDemographicContext(demographicInput?.dateOfBirth, demographicInput?.gender);

    const cacheHash = this.generateCacheHash(cardKey, placement, userName, demographic);

    // 1. Check database cache first (require full schema with superpower & energyCode)
    const cached = await CardInterpretation.findOne({ cacheHash, cardKey });
    if (cached && cached.superpower && cached.energyCode) {
      const sign = placement.signName || 'इस राशि';
      const house = placement.house ? `${placement.house}वें` : 'लग्न';
      const nak = placement.nak ? `नक्षत्र ${placement.nak}` : '';

      const enrichedHindi: HindiInterpretationData = {
        title: cached.hindiInterpretation?.title || cached.energyCode.titleHindi || 'दिव्य ऊर्जा-प्रतीक',
        superpower:
          cached.hindiInterpretation?.superpower ||
          'अडिग आत्मविश्वास और विषम परिस्थिति में भी संतुलन स्थापित करने की स्वाभाविक योग्यता।',
        challenges:
          cached.hindiInterpretation?.challenges ||
          'ऊर्जा के अत्यधिक बिखराव से बचना और सही दिशा में एकाग्रता बनाए रखना मुख्य चुनौती है।',
        shadowSelf:
          cached.hindiInterpretation?.shadowSelf ||
          'कठिनाइयों में अपनी कोमलता को छिपा लेना और अत्यधिक कठोरता का मुखौटा ओढ़ना।',
        soulPurpose:
          cached.hindiInterpretation?.soulPurpose ||
          'आंतरिक चेतना को जागृत कर अपने कर्मों को उच्च संप्रभु उद्देश्य के साथ जोड़ना।',
        affirmation: cached.hindiInterpretation?.affirmation || cached.energyCode.affirmationHindi,
        deeperExplanation:
          cached.hindiInterpretation?.deeperExplanation ||
          `${userName} की जन्म कुंडली में ${cardTitle} (${cardKey}) का यह स्थान ${sign} और ${house} भाव में स्थित है। ${nak ? `यह ${nak} के प्रभाव क्षेत्र में संचालित होता है। ` : ''}यह खगोलीय स्थिति आपके भीतर स्वाभाविक अंतर्दृष्टि, संप्रभु आत्म-विश्वास और सामूहिक सामंजस्य का संचार करती है। यह बिंदु आपको बाहरी दबावों से अप्रभावित रहकर अपने उच्चतम जीवन उद्देश्य और धर्म के मार्ग पर अडिग रहने का सामर्थ्य प्रदान करता है।`,
        reflectionPrompt:
          cached.hindiInterpretation?.reflectionPrompt ||
          'आप अपने आंतरिक सत्य और बाह्य जिम्मेदारियों के मध्य किस प्रकार पूर्ण संतुलन स्थापित कर सकते हैं?',
        dharmaConnection:
          cached.hindiInterpretation?.dharmaConnection ||
          'यह खगोलीय स्थिति आपके पुरुषार्थ और कर्म-पथ को उच्च आध्यात्मिक चेतना और नैतिक कर्तव्य के साथ जोड़ती है।',
        practicalAction:
          cached.hindiInterpretation?.practicalAction ||
          'आज के दिन कुछ समय शांत बैठकर अपने आत्म-ध्येय का स्मरण करें और एक सजग व कल्याणकारी निर्णय लें।',
      };

      if (!cached.hindiInterpretation?.deeperExplanation) {
        CardInterpretation.updateOne(
          { _id: cached._id },
          { $set: { hindiInterpretation: enrichedHindi } }
        ).catch((err: any) => console.warn('Could not backfill hindiInterpretation:', err?.message));
      }

      return {
        sovereignAvatarPhrase: cached.sovereignAvatarPhrase,
        deeperExplanation: cached.deeperExplanation,
        reflectionPrompt: cached.reflectionPrompt,
        dharmaConnection: cached.dharmaConnection,
        practicalAction: cached.practicalAction,
        isAiGenerated: cached.isAiGenerated,
        demographicLens: demographic.lifeStage,
        superpower: cached.superpower,
        challenges: cached.challenges,
        shadowSelf: cached.shadowSelf,
        soulPurpose: cached.soulPurpose,
        energyCode: {
          title: cached.energyCode.title || 'The Cosmic Architect',
          titleHindi: cached.energyCode.titleHindi || 'गतिमान निर्माता',
          cosmicVector: cached.energyCode.cosmicVector || 'COSMIC-VECTOR',
          bijaTrigger: cached.energyCode.bijaTrigger || 'AUM',
          affirmation: cached.energyCode.affirmation || 'I align with the infinite cosmic order.',
          affirmationHindi: cached.energyCode.affirmationHindi,
          powerColor: cached.energyCode.powerColor || 'Gold & White',
        },
        synergy: cached.synergy,
        hindiInterpretation: enrichedHindi,
      };
    }

    // 2. Call Gemini API if key is configured
    if (this.apiKey && this.apiKey.trim().length > 5) {
      try {
        const aiResult = await this.callGeminiApi(
          cardKey,
          cardTitle,
          cardTheme,
          placement,
          userName,
          demographic
        );
        await CardInterpretation.create({
          userId: userId ? userId : undefined,
          cardKey,
          cacheHash,
          sovereignAvatarPhrase: aiResult.sovereignAvatarPhrase,
          deeperExplanation: aiResult.deeperExplanation,
          reflectionPrompt: aiResult.reflectionPrompt,
          dharmaConnection: aiResult.dharmaConnection,
          practicalAction: aiResult.practicalAction,
          superpower: aiResult.superpower,
          challenges: aiResult.challenges,
          shadowSelf: aiResult.shadowSelf,
          soulPurpose: aiResult.soulPurpose,
          energyCode: aiResult.energyCode,
          synergy: aiResult.synergy,
          hindiInterpretation: aiResult.hindiInterpretation,
          isAiGenerated: true,
        });
        return aiResult;
      } catch (err: any) {
        console.warn('⚠️ Gemini interpretation failed; engaging rule-based cosmic synthesis:', err.message);
      }
    }

    // 3. Fallback: Generate personalized astronomical synthesis using the user's real chart facts and demographic lens
    const fallback = this.generateDeterministicSynthesis(
      cardKey,
      cardTitle,
      cardTheme,
      placement,
      userName,
      demographic
    );

    await CardInterpretation.create({
      userId: userId ? userId : undefined,
      cardKey,
      cacheHash,
      sovereignAvatarPhrase: fallback.sovereignAvatarPhrase,
      deeperExplanation: fallback.deeperExplanation,
      reflectionPrompt: fallback.reflectionPrompt,
      dharmaConnection: fallback.dharmaConnection,
      practicalAction: fallback.practicalAction,
      superpower: fallback.superpower,
      challenges: fallback.challenges,
      shadowSelf: fallback.shadowSelf,
      soulPurpose: fallback.soulPurpose,
      energyCode: fallback.energyCode,
      synergy: fallback.synergy,
      hindiInterpretation: fallback.hindiInterpretation,
      isAiGenerated: false,
    });

    return fallback;
  }

  /**
   * Generate Sovereign Avatar Phrase for user's Atma Karaka planet & placement
   */
  public async generateSovereignAvatar(
    akPlanet: string,
    akPlacement: IAstronomicalPlacement,
    userName: string,
    dateOfBirth?: string,
    gender?: string
  ): Promise<{ avatarPhrase: string; avatarSummary: string; isAiGenerated: boolean }> {
    const sign = akPlacement.signName || 'Sacred Space';
    const house = getOrdinalHouse(akPlacement.house);
    const nak = akPlacement.nak ? `under the stars of ${akPlacement.nak}` : '';
    const demographic = computeDemographicContext(dateOfBirth, gender);

    if (this.apiKey && this.apiKey.trim().length > 5) {
      try {
        const prompt = `You are the master astrological oracle for Parrot Cards. 
Generate a Sovereign Avatar Phrase and poetic 2-sentence summary for a seeker named ${userName}.
Demographic Context: ${demographic.lifeStage} (${demographic.age != null ? demographic.age + ' years old' : 'unspecified age'}), Lens: ${demographic.lensDescription}.
Their soul planet (Atma Karaka) is ${akPlanet}, placed in ${sign} in the ${house} ${nak}.
Dispositor / House Lord: ${akPlacement.houseLord || 'Independent'}.
Nadi Amsha frequency: ${akPlacement.ruler || akPlacement.nadi || 'Sovereign Nexus'}.

Respond strictly in JSON format with two keys:
"avatarPhrase": a majestic, 4-8 word title (e.g. "The Radiant Architect of the Ninth Horizon"),
"avatarSummary": an inspiring 2-sentence synthesis of their sovereign destiny.`;

        const text = await this.executeGenerateContent(prompt, 0.7, 12000);
        const parsed = this.cleanAndParseJson<{ avatarPhrase?: string; avatarSummary?: string }>(text);
        if (parsed?.avatarPhrase) {
          return {
            avatarPhrase: parsed.avatarPhrase,
            avatarSummary: parsed.avatarSummary || '',
            isAiGenerated: true,
          };
        }
      } catch (e: any) {
        console.warn('⚠️ Gemini sovereign avatar call failed, using deterministic synthesis:', e.message);
      }
    }

    // High-quality deterministic generation from chart placement and demographic context
    const avatarPhrase = `The ${akPlanet} Sovereign of ${sign}: Guardian of the ${house}`;
    const avatarSummary = `With ${akPlanet} crowned as your Atma Karaka in ${sign}, your soul came into this incarnation to master the spiritual lessons of ${house} through the lens of ${demographic.lifeStage}. You hold the authority to lead through unwavering inner integrity.`;
    return { avatarPhrase, avatarSummary, isAiGenerated: false };
  }

  private async callGeminiApi(
    cardKey: string,
    cardTitle: string,
    cardTheme: string,
    placement: IAstronomicalPlacement,
    userName: string,
    demographic: DemographicContext
  ): Promise<CardInterpretationOutput> {
    const cleanSign = placement.signName ? placement.signName.split(' • ')[0] : 'Vedic Sign';
    const degStr = placement.deg != null ? `${placement.deg.toFixed(2)}°` : '';
    const nakStr = placement.nak ? `${placement.nak}${placement.pada ? ` Pada ${placement.pada}` : ''}` : '';
    const navStr = placement.navamshaSignName ? `${placement.navamshaSignName} Navamsha` : '';
    const cosmicVector = [cleanSign && degStr ? `${cleanSign} ${degStr}` : cleanSign, nakStr, navStr].filter(Boolean).join(' · ');

    const prompt = `You are the master Vedic Archetype Engine for "Parrot Cards".
Translate high-precision Jyotish mathematical telemetry into an intuitive, deep, modular archetype card for ${userName}.

Card Details:
- Name: "${cardTitle}" (${cardKey}) - Theme: ${cardTheme}
- Demographic Lens: ${demographic.lifeStage} (${demographic.age != null ? demographic.age + ' years old' : 'unspecified age'}, Gender: ${demographic.gender || 'unspecified'})

Astrological Coordinates:
- Sign: ${placement.signName || 'Unknown'} (${placement.sign != null ? placement.sign : '—'})
- House: ${placement.house ? `${placement.house}th House` : 'Lagna (1st House)'}
- Longitude / Degree: ${placement.deg != null ? `${placement.deg.toFixed(2)}°` : 'Exact'}
- Nakshatra: ${placement.nak || 'Cosmic'} (Pada ${placement.pada || 1}, Lord: ${placement.lord || 'Self'})
- Navamsha (D9): ${placement.navamshaSignName || (placement.navamshaSign != null ? `Sign ${placement.navamshaSign + 1}` : 'Harmonic')}
- House Lord: ${placement.houseLord || 'Ruler'}
- Karaka: ${placement.kar?.name || (placement.isSovereign ? 'Atma Karaka' : 'Karmic Indicator')}

Generate a comprehensive reading applying the 6 canonical Parrot Cards lenses in English and Hindi.
Respond ONLY with strict valid JSON with the following schema:
{
  "energyCode": {
    "title": "A striking archetype title in English (e.g. 'The Kinetic Architect', 'The Sovereign Crucible', 'The Royal Sentinel', 'The Master Tactician')",
    "titleHindi": "Archetype title in Hindi (e.g. 'गतिमान निर्माता', 'परम रस-साधक', 'दुर्ग-रक्षक / सेनापति')",
    "cosmicVector": "${cosmicVector}",
    "bijaTrigger": "A traditional Vedic seed syllable/mantra associated with this planetary frequency (e.g. 'DRAAM', 'SHREEM', 'KLEEM', 'KRAAM', 'AIM')",
    "affirmation": "A powerful 1-sentence sovereign affirmation in English",
    "affirmationHindi": "1-sentence sovereign affirmation in Hindi",
    "powerColor": "2-3 evocative power colors (e.g. 'Royal Crimson & Gold', 'Obsidian & Gold', 'Emerald & Saffron')"
  },
  "superpower": "A compelling description of the seeker's supreme innate gift, soul talent, and highest capacity when operating through this placement.",
  "challenges": "Specific karmic hurdles, testing grounds, friction points, and subconscious traps they must overcome.",
  "shadowSelf": "Hidden unconscious coping patterns, blindspots, and toxic loops they tend to fall into under stress.",
  "soulPurpose": "The ultimate spiritual intent and divine reason why the soul chose this specific placement in this lifetime.",
  "synergy": "How this archetype interacts dynamically with connected placements (e.g. aspects, navamsha resonance, or conjunctions).",
  "hindiInterpretation": {
    "superpower": "Superpower description in Hindi (सरल, प्रभावशाली हिंदी)",
    "challenges": "Challenges description in Hindi",
    "shadowSelf": "Shadow Self description in Hindi",
    "soulPurpose": "Soul Purpose description in Hindi",
    "deeperExplanation": "2-3 rich paragraphs in Hindi explaining how this astronomical placement influences their path through their demographic lens (गहन शोध व कॉस्मिक सामंजस्य की संपूर्ण व्याख्या हिंदी में)",
    "reflectionPrompt": "One transformative, piercing self-inquiry question in Hindi (आत्म-मंथन व चिंतन प्रश्न हिंदी में)",
    "dharmaConnection": "Concise paragraph in Hindi explaining Purushartha dharma connection (पुरुषार्थ व कर्म दिशा हिंदी में)",
    "practicalAction": "One concrete grounded behavioral action in Hindi (आज का व्यावहारिक कर्म हिंदी में)",
    "synergy": "One rich, poetic sentence in Hindi explaining astrological synergy and combination (कार्ड सह-संबंध / कॉम्बिनेशन की व्याख्या हिंदी में)"
  },
  "sovereignAvatarPhrase": "A poetic 4-6 word moniker connecting this placement to the seeker",
  "deeperExplanation": "2-3 rich paragraphs explaining how this astronomical placement influences their path through their specific demographic lens (${demographic.lifeStage})",
  "reflectionPrompt": "One transformative, piercing self-inquiry question grounded in their current life stage",
  "dharmaConnection": "A concise paragraph explaining how this connects to their Purushartha purpose",
  "practicalAction": "One concrete grounded ritual or behavioral action they can practice today"
}`;

    const text = await this.executeGenerateContent(prompt, 0.65, 12000);
    const parsed = this.cleanAndParseJson<any>(text) || {};

    const fallback = this.generateDeterministicSynthesis(
      cardKey,
      cardTitle,
      cardTheme,
      placement,
      userName,
      demographic
    );

    const defaultEnergyCode: EnergyCodeData = {
      title: parsed.energyCode?.title || `The ${cardTitle} Archetype`,
      titleHindi: parsed.energyCode?.titleHindi || 'दिव्य ऊर्जा-प्रतीक',
      cosmicVector: parsed.energyCode?.cosmicVector || cosmicVector,
      bijaTrigger: parsed.energyCode?.bijaTrigger || 'AUM',
      affirmation:
        parsed.energyCode?.affirmation ||
        'I anchor divine wisdom and align with my highest sovereign path.',
      affirmationHindi:
        parsed.energyCode?.affirmationHindi ||
        'मैं अपने दिव्य सामर्थ्य को पहचानकर सर्वोच्च आत्म-ज्ञान में स्थित होता हूँ।',
      powerColor: parsed.energyCode?.powerColor || 'Celestial Gold & Indigo',
    };

    return {
      sovereignAvatarPhrase: parsed.sovereignAvatarPhrase || `The Weaver of ${placement.signName || cardTitle}`,
      deeperExplanation: parsed.deeperExplanation || 'A powerful cosmic placement anchoring your chart.',
      reflectionPrompt: parsed.reflectionPrompt || 'What is this placement asking you to surrender or claim?',
      dharmaConnection: parsed.dharmaConnection || 'Aligns your natural action with your higher spiritual purpose.',
      practicalAction: parsed.practicalAction || 'Take 5 minutes in silent contemplation today.',
      superpower:
        parsed.superpower ||
        'Innate discernment, strategic resilience, and the capacity to transmute complex challenges into spiritual mastery.',
      challenges:
        parsed.challenges ||
        'Overcoming internal doubt, avoiding premature exhaustion, and maintaining balance during unexpected cycles.',
      shadowSelf:
        parsed.shadowSelf ||
        'Defensive isolation, over-analyzing emotional needs, and resisting support when pressure mounts.',
      soulPurpose:
        parsed.soulPurpose ||
        'To pioneer conscious mastery in your domain, turning karmic inheritance into an empowering sanctuary for others.',
      energyCode: defaultEnergyCode,
      synergy:
        parsed.synergy ||
        `Resonates with your ${placement.navamshaSignName || 'Navamsha'} harmonic and strengthens your sovereign foundation.`,
      hindiInterpretation: {
        title: parsed.hindiInterpretation?.title || defaultEnergyCode.titleHindi,
        superpower:
          parsed.hindiInterpretation?.superpower ||
          'अडिग आत्मविश्वास और विषम से विषम परिस्थिति में भी संतुलन स्थापित करने की स्वाभाविक योग्यता।',
        challenges:
          parsed.hindiInterpretation?.challenges ||
          'दूसरों की नकारात्मक ऊर्जा से स्वयं को सुरक्षित रखना और सही समय पर सीमाएं निर्धारित करना।',
        shadowSelf:
          parsed.hindiInterpretation?.shadowSelf ||
          'कठिनाइयों में अपनी कोमलता को छिपा लेना और अत्यधिक कठोरता का मुखौटा ओढ़ना।',
        soulPurpose:
          parsed.hindiInterpretation?.soulPurpose ||
          'यह सिद्ध करना कि सच्ची संप्रभुता बाहरी नियंत्रण में नहीं, बल्कि आंतरिक अनुशासन और आत्म-समर्पण में निहित है।',
        deeperExplanation:
          parsed.hindiInterpretation?.deeperExplanation ||
          fallback.hindiInterpretation?.deeperExplanation,
        reflectionPrompt:
          parsed.hindiInterpretation?.reflectionPrompt ||
          fallback.hindiInterpretation?.reflectionPrompt,
        dharmaConnection:
          parsed.hindiInterpretation?.dharmaConnection ||
          fallback.hindiInterpretation?.dharmaConnection,
        practicalAction:
          parsed.hindiInterpretation?.practicalAction ||
          fallback.hindiInterpretation?.practicalAction,
        synergy:
          parsed.hindiInterpretation?.synergy ||
          fallback.hindiInterpretation?.synergy,
      },
      isAiGenerated: true,
      demographicLens: demographic.lifeStage,
    };
  }

  private generateDeterministicSynthesis(
    cardKey: string,
    cardTitle: string,
    cardTheme: string,
    placement: IAstronomicalPlacement,
    userName: string,
    demographic: DemographicContext
  ): CardInterpretationOutput {
    const sign = placement.signName || 'the Cosmic Zodiac';
    const house = placement.house ? `House ${placement.house}` : 'the Ascendant';
    const nak = placement.nak ? `within the lunar mansion of ${placement.nak}` : '';
    const ruler = placement.ruler ? `governed by the subtle rhythm of ${placement.ruler}` : '';
    const lord = placement.houseLord ? `disposed by ${placement.houseLord}` : '';
    const cleanSign = placement.signName ? placement.signName.split(' • ')[0] : 'Vedic Sign';
    const degStr = placement.deg != null ? `${placement.deg.toFixed(2)}°` : '';
    const nakStr = placement.nak ? `${placement.nak}${placement.pada ? ` Pada ${placement.pada}` : ''}` : '';
    const navStr = placement.navamshaSignName ? `${placement.navamshaSignName} Navamsha` : '';
    const cosmicVector = [cleanSign && degStr ? `${cleanSign} ${degStr}` : cleanSign, nakStr, navStr].filter(Boolean).join(' · ');

    const keyLower = cardKey.toLowerCase();
    let title = 'The Sovereign Architect';
    let titleHindi = 'संप्रभु निर्माता';
    let bija = 'AUM';
    let powerColor = 'Solar Gold & Obsidian';

    if (keyLower.includes('sun')) {
      title = 'The Solar Sovereign';
      titleHindi = 'सूर्य प्रभुत्व';
      bija = 'HRAAM';
      powerColor = 'Solar Gold & Royal Crimson';
    } else if (keyLower.includes('moon')) {
      title = 'The Cosmic Oracle';
      titleHindi = 'चंद्र अंतर्दृष्टि';
      bija = 'SHRAAM';
      powerColor = 'Silver & Pearl White';
    } else if (keyLower.includes('mars')) {
      title = 'The Royal Sentinel';
      titleHindi = 'दुर्ग-रक्षक / सेनापति';
      bija = 'KRAAM';
      powerColor = 'Crimson & Polished Copper';
    } else if (keyLower.includes('mercury')) {
      title = 'The Kinetic Architect';
      titleHindi = 'गतिमान निर्माता';
      bija = 'BRAAM';
      powerColor = 'Emerald & Mercury Green';
    } else if (keyLower.includes('jupiter')) {
      title = 'The Master Tactician';
      titleHindi = 'दिव्य रणनीतिकार';
      bija = 'GRAAM';
      powerColor = 'Golden Topaz & Amber';
    } else if (keyLower.includes('venus')) {
      title = 'The Sovereign Crucible';
      titleHindi = 'परम रस-साधक';
      bija = 'DRAAM';
      powerColor = 'Rose Quartz & Diamond White';
    } else if (keyLower.includes('saturn')) {
      title = 'The Timeless Commander';
      titleHindi = 'काल-विजेता';
      bija = 'PRAAM';
      powerColor = 'Obsidian & Midnight Blue';
    } else if (keyLower.includes('rahu')) {
      title = 'The Eclipse Catalyst';
      titleHindi = 'माया-भंजक';
      bija = 'BHRAAM';
      powerColor = 'Smoky Quartz & Electric Violet';
    } else if (keyLower.includes('ketu')) {
      title = 'The Void Alchemist';
      titleHindi = 'मोक्ष-संकेतक';
      bija = 'SRAAM';
      powerColor = 'Sacred Ash & Indigo';
    } else if (keyLower.includes('lagna')) {
      title = 'The Inception Vanguard';
      titleHindi = 'चेतना-उद्भव';
      bija = 'AUM';
      powerColor = 'Prismatic White & Gold';
    } else if (keyLower.includes('yogi') && !keyLower.includes('avayogi')) {
      title = 'The Catalyst of Fortune';
      titleHindi = 'सौभाग्य उत्प्रेरक';
      bija = 'SHREEM';
      powerColor = 'Radiant Gold & Saffron';
    } else if (keyLower.includes('avayogi')) {
      title = 'The Crucible of Trial';
      titleHindi = 'कठोर परीक्षा केंद्र';
      bija = 'HUM';
      powerColor = 'Iron Grey & Obsidian';
    } else if (keyLower.includes('sphuta')) {
      title = 'The Fatal Point Vector';
      titleHindi = 'सूक्ष्म बिंदु संकेतक';
      bija = 'AUM';
      powerColor = 'Celestial Indigo & Silver';
    }

    return {
      sovereignAvatarPhrase: `The Awakened Flame of ${sign}`,
      deeperExplanation: `In ${userName}'s natal sky, ${cardTitle} (${cardKey}) is anchored in ${sign} in ${house} ${nak} ${ruler} ${lord}. Grounded through the lens of ${demographic.lifeStage}, this placement guides your capacity to manifest ${cardTheme.toLowerCase()} with sovereign clarity. In classical Vedic analysis, this point invites conscious integration of your personal impulse with cosmic order: ${demographic.lensDescription}`,
      reflectionPrompt: `How can you honor both your natural impulse in ${sign} and the higher sovereign duty calling you forward in this stage of life?`,
      dharmaConnection: `This card directly fuels your Purushartha alignment by transmuting personal experience into enduring, honorable contribution.`,
      practicalAction: `Acknowledge one genuine sovereign action in this domain today with quiet inner conviction.`,
      superpower: `Magnifies your instinctive authority and capacity to establish equilibrium even amidst chaotic external tides.`,
      challenges: `Guarding against fatigue from absorbing ungrounded friction, and maintaining strict discernment over what merits your sacred attention.`,
      shadowSelf: `Suppression of authentic vulnerability, masking internal unease behind rigid composure or intellectual detachment.`,
      soulPurpose: `To anchor sovereign balance in this world, proving that true power arises not from domination, but from absolute spiritual alignment.`,
      energyCode: {
        title,
        titleHindi,
        cosmicVector,
        bijaTrigger: bija,
        affirmation: `I stand centered in my sovereign truth, turning every circumstance into an altar of conscious elevation.`,
        affirmationHindi: `मैं अपने आत्म-सत्य में सुदृढ़ खड़ा हूँ और प्रत्येक परिस्थिति को आत्म-विकास का माध्यम बनाता हूँ।`,
        powerColor,
      },
      synergy: `Harmonizes with ${placement.houseLord || 'your ruler'} and directs evolutionary prana through your Navamsha (${placement.navamshaSignName || 'D9'}).`,
      hindiInterpretation: {
        title: titleHindi,
        superpower: `अडिग आत्मविश्वास और विषम से विषम परिस्थिति में भी संतुलन व दिशा स्थापित करने की स्वाभाविक योग्यता।`,
        challenges: `दूसरों की नकारात्मक ऊर्जा से स्वयं को सुरक्षित रखना और सही समय पर सीमाएं निर्धारित करना।`,
        shadowSelf: `कठिनाइयों में अपनी कोमलता को छिपा लेना और अत्यधिक कठोरता का मुखौटा ओढ़ना।`,
        soulPurpose: `यह सिद्ध करना कि सच्ची संप्रभुता बाहरी नियंत्रण में नहीं, बल्कि आंतरिक अनुशासन और आत्म-समर्पण में निहित है।`,
        deeperExplanation: `${userName} की जन्म कुंडली में ${cardTitle} (${cardKey}) का यह स्थान ${sign} राशि और ${house} भाव में स्थित है। ${placement.nak ? `यह नक्षत्र ${placement.nak} और ${placement.lord || ''} के प्रभाव क्षेत्र में संचालित होता है। ` : ''}यह खगोलीय स्थिति आपके भीतर स्वाभाविक अंतर्दृष्टि, संप्रभु आत्म-विश्वास और सामूहिक सामंजस्य का संचार करती है। यह बिंदु आपको बाहरी दबावों से अप्रभावित रहकर अपने उच्चतम जीवन उद्देश्य और धर्म के मार्ग पर अडिग रहने का सामर्थ्य प्रदान करता है।`,
        reflectionPrompt: 'आप अपने आंतरिक सत्य और बाह्य जिम्मेदारियों के मध्य किस प्रकार पूर्ण संतुलन स्थापित कर सकते हैं?',
        dharmaConnection: 'यह खगोलीय स्थिति आपके पुरुषार्थ और कर्म-पथ को उच्च आध्यात्मिक चेतना और नैतिक कर्तव्य के साथ जोड़ती है।',
        practicalAction: 'आज के दिन कुछ समय शांत बैठकर अपने आत्म-ध्येय का स्मरण करें और एक सजग व कल्याणकारी निर्णय लें।',
        synergy: `यह खगोलीय स्थिति ${placement.houseLord ? `${placement.houseLord} ग्रह` : 'आपके लग्नेश'} के साथ सामंजस्य स्थापित करती है और ${placement.navamshaSignName ? `${placement.navamshaSignName} नवांश` : 'नवांश'} के माध्यम से सकारात्मक संतुलन व ऊर्जा का विस्तार करती है।`,
      },
      isAiGenerated: false,
      demographicLens: demographic.lifeStage,
    };
  }
}
