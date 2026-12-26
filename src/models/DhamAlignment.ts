import mongoose, { Document, Schema } from 'mongoose';

export interface IDhamAlignment extends Document {
  userId?: mongoose.Types.ObjectId;
  guestSessionId?: string;
  entityId: string;
  entityType: 'dham' | 'card';
  durationSeconds: number;
  bearingDegrees?: number;
  latitude?: number;
  longitude?: number;
  createdAt: Date;
}

const dhamAlignmentSchema = new Schema<IDhamAlignment>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    guestSessionId: { type: String, index: true },
    entityId: { type: String, required: true, trim: true, maxlength: 80, index: true },
    entityType: { type: String, enum: ['dham', 'card'], required: true, default: 'dham' },
    durationSeconds: { type: Number, required: true, min: 0, max: 3600, default: 0 },
    bearingDegrees: { type: Number, min: 0, max: 360 },
    latitude: { type: Number, min: -90, max: 90 },
    longitude: { type: Number, min: -180, max: 180 },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

dhamAlignmentSchema.index({ userId: 1, entityId: 1 });
dhamAlignmentSchema.index({ guestSessionId: 1, entityId: 1 });

export const DhamAlignment =
  mongoose.models.DhamAlignment || mongoose.model<IDhamAlignment>('DhamAlignment', dhamAlignmentSchema);
