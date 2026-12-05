import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IFloor extends Document {
  buildingId: Types.ObjectId;
  name: string;
  order: number;
  createdAt: Date;
  updatedAt: Date;
}

const FloorSchema = new Schema<IFloor>(
  {
    buildingId: { type: Schema.Types.ObjectId, ref: 'Building', required: true, index: true },
    name: { type: String, required: true, trim: true },
    order: { type: Number, required: true },
  },
  { timestamps: true }
);

export const Floor =
  (mongoose.models.Floor as mongoose.Model<IFloor> | undefined) ||
  mongoose.model<IFloor>('Floor', FloorSchema);
