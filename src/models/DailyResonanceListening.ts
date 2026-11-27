import mongoose, { Document, Schema } from 'mongoose';

export interface IDailyResonanceListening extends Document {
  userId: mongoose.Types.ObjectId;
  recordingId: mongoose.Types.ObjectId;
  playbackId: string;
  positionSeconds: number;
  listenedSeconds: number;
  durationSeconds: number;
  hasMeaningfulPlay: boolean;
  completed: boolean;
  lastListenedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const DailyResonanceListeningSchema = new Schema<IDailyResonanceListening>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    recordingId: { type: Schema.Types.ObjectId, ref: 'DailyRecording', required: true },
    playbackId: { type: String, required: true, maxlength: 64 },
    positionSeconds: { type: Number, required: true, min: 0, default: 0 },
    listenedSeconds: { type: Number, required: true, min: 0, default: 0 },
    durationSeconds: { type: Number, required: true, min: 0, default: 0 },
    hasMeaningfulPlay: { type: Boolean, default: false },
    completed: { type: Boolean, default: false },
    lastListenedAt: { type: Date, required: true, default: Date.now },
  },
  { timestamps: true }
);

DailyResonanceListeningSchema.index(
  { userId: 1, recordingId: 1, playbackId: 1 },
  { unique: true }
);
DailyResonanceListeningSchema.index({ userId: 1, updatedAt: -1 });

export const DailyResonanceListening = mongoose.model<IDailyResonanceListening>(
  'DailyResonanceListening',
  DailyResonanceListeningSchema,
  // Preserve the existing listening-history collection after renaming this model.
  'dailyrituallistenings'
);
