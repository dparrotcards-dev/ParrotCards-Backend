import mongoose, { Document, Schema } from 'mongoose';

export interface IDailyRecording extends Document {
  title: string;
  recordingDate: string;
  isPublished: boolean;
  publishedAt?: Date;
  audioFileId: mongoose.Types.ObjectId;
  audioOriginalName: string;
  audioContentType: string;
  audioSize: number;
  durationSeconds?: number;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const DailyRecordingSchema = new Schema<IDailyRecording>(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    recordingDate: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
      index: true,
    },
    isPublished: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date },
    audioFileId: { type: Schema.Types.ObjectId, required: true, unique: true },
    audioOriginalName: { type: String, required: true, maxlength: 120 },
    audioContentType: { type: String, required: true },
    audioSize: { type: Number, required: true, min: 1 },
    durationSeconds: { type: Number, min: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

DailyRecordingSchema.index({ isPublished: 1, recordingDate: -1, publishedAt: -1 });

export const DailyRecording = mongoose.model<IDailyRecording>(
  'DailyRecording',
  DailyRecordingSchema
);
