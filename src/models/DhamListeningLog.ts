import mongoose, { Document, Schema } from 'mongoose';

export interface IDhamListeningLog extends Document {
  userId?: mongoose.Types.ObjectId;
  guestSessionId?: string;
  dateKey: string; // YYYY-MM-DD in IST
  recordingId: string;
  playedSeconds: number;
  updatedAt: Date;
  createdAt: Date;
}

const dhamListeningLogSchema = new Schema<IDhamListeningLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    guestSessionId: { type: String, index: true },
    dateKey: { type: String, required: true, trim: true, index: true },
    recordingId: { type: String, required: true, trim: true, maxlength: 100 },
    playedSeconds: { type: Number, required: true, min: 0, max: 3600, default: 0 },
  },
  { timestamps: true },
);

dhamListeningLogSchema.index({ userId: 1, dateKey: 1, recordingId: 1 });
dhamListeningLogSchema.index({ guestSessionId: 1, dateKey: 1, recordingId: 1 });

export const DhamListeningLog =
  mongoose.models.DhamListeningLog ||
  mongoose.model<IDhamListeningLog>('DhamListeningLog', dhamListeningLogSchema);
