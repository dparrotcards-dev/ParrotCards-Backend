import mongoose, { Document, Schema } from 'mongoose';

export type SankalpStatus = 'CREATED' | 'PAID' | 'FAILED';

export interface ISankalpRegistration extends Document {
  userId?: mongoose.Types.ObjectId;
  userEmail?: string;
  orderId: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  guestSessionId?: string;
  fullName: string;
  fatherName: string;
  gender: string;
  gotra?: string;
  country: string;
  state: string;
  city: string;
  durationSeconds?: number;
  audioMimeType?: string;
  audioData?: Buffer;
  amountPaise: number;
  currency: string;
  status: SankalpStatus;
  paidAt?: Date;
  adminNotificationSentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SankalpRegistrationSchema = new Schema<ISankalpRegistration>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    userEmail: { type: String, trim: true, lowercase: true, index: true },
    orderId: { type: String, required: true, unique: true, index: true },
    razorpayOrderId: { type: String, required: true, unique: true, index: true },
    razorpayPaymentId: { type: String, index: true },
    razorpaySignature: { type: String },
    guestSessionId: { type: String, index: true },
    fullName: { type: String, required: true, trim: true, maxlength: 140 },
    fatherName: { type: String, required: true, trim: true, maxlength: 140 },
    gender: { type: String, required: true, trim: true, maxlength: 30 },
    gotra: { type: String, trim: true, maxlength: 100 },
    country: { type: String, required: true, trim: true, maxlength: 100 },
    state: { type: String, required: true, trim: true, maxlength: 100 },
    city: { type: String, required: true, trim: true, maxlength: 120 },
    durationSeconds: { type: Number, min: 0, max: 3600 },
    audioMimeType: { type: String, maxlength: 80 },
    audioData: { type: Buffer, select: false },
    amountPaise: { type: Number, required: true, default: 100 },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['CREATED', 'PAID', 'FAILED'],
      default: 'CREATED',
      index: true,
    },
    paidAt: { type: Date },
    adminNotificationSentAt: { type: Date },
  },
  { timestamps: true },
);

export const SankalpRegistration = mongoose.model<ISankalpRegistration>(
  'SankalpRegistration',
  SankalpRegistrationSchema,
);
