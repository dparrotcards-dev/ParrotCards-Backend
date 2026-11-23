import mongoose, { Schema, Document } from 'mongoose';

export interface IEnergyCode {
  title: string;
  titleHindi?: string;
  cosmicVector: string;
  bijaTrigger: string;
  affirmation: string;
  affirmationHindi?: string;
  powerColor: string;
}

export interface IHindiInterpretation {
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

export interface ICardInterpretation extends Document {
  userId?: mongoose.Types.ObjectId;
  cardKey: string;
  cacheHash: string;
  sovereignAvatarPhrase?: string;
  deeperExplanation: string;
  reflectionPrompt: string;
  dharmaConnection: string;
  practicalAction: string;
  superpower?: string;
  challenges?: string;
  shadowSelf?: string;
  soulPurpose?: string;
  energyCode?: IEnergyCode;
  synergy?: string;
  hindiInterpretation?: IHindiInterpretation;
  isAiGenerated: boolean;
  generatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CardInterpretationSchema = new Schema<ICardInterpretation>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true, sparse: true },
    cardKey: { type: String, required: true, index: true },
    cacheHash: { type: String, required: true, index: true },
    sovereignAvatarPhrase: { type: String },
    deeperExplanation: { type: String, required: true },
    reflectionPrompt: { type: String, required: true },
    dharmaConnection: { type: String, default: '' },
    practicalAction: { type: String, default: '' },
    superpower: { type: String },
    challenges: { type: String },
    shadowSelf: { type: String },
    soulPurpose: { type: String },
    energyCode: {
      title: { type: String },
      titleHindi: { type: String },
      cosmicVector: { type: String },
      bijaTrigger: { type: String },
      affirmation: { type: String },
      affirmationHindi: { type: String },
      powerColor: { type: String },
    },
    synergy: { type: String },
    hindiInterpretation: {
      title: { type: String },
      superpower: { type: String },
      challenges: { type: String },
      shadowSelf: { type: String },
      soulPurpose: { type: String },
      affirmation: { type: String },
      deeperExplanation: { type: String },
      reflectionPrompt: { type: String },
      dharmaConnection: { type: String },
      practicalAction: { type: String },
      synergy: { type: String },
    },
    isAiGenerated: { type: Boolean, default: true },
    generatedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

CardInterpretationSchema.index({ cacheHash: 1, cardKey: 1 }, { unique: true });

export const CardInterpretation = mongoose.model<ICardInterpretation>('CardInterpretation', CardInterpretationSchema);
