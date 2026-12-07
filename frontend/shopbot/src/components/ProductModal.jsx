import { X } from 'lucide-react';

export default function ProductModal({ product, newProduct, setNewProduct, onSubmit, onClose }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal sm" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{product ? 'Edit Product' : 'Add Product'}</h2>
          <button className="btn-icon" onClick={onClose}><X size={16} /></button>
        </div>
        <form onSubmit={onSubmit}>
          <div className="modal-body">
            <label className="field">
              <span>Name</span>
              <input
                required
                value={newProduct.name}
                onChange={e => setNewProduct({ ...newProduct, name: e.target.value })}
                placeholder="e.g. atta"
              />
            </label>
            <div className="field-row">
              <label className="field">
                <span>Price</span>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={newProduct.price}
                  onChange={e => setNewProduct({ ...newProduct, price: e.target.value })}
                  placeholder="45"
                />
              </label>
              <label className="field">
                <span>Unit</span>
                <select
                  value={newProduct.unit}
                  onChange={e => setNewProduct({ ...newProduct, unit: e.target.value })}
                >
                  <option value="piece">piece</option>
                  <option value="packet">packet</option>
                  <option value="kg">kg</option>
                  <option value="gm">gm</option>
                  <option value="litre">litre</option>
                </select>
              </label>
            </div>
            <div className="field-row">
              <label className="field">
                <span>Stock</span>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={newProduct.stock_quantity}
                  onChange={e => setNewProduct({ ...newProduct, stock_quantity: e.target.value })}
                  placeholder="100"
                />
              </label>
              <label className="field">
                <span>Reorder Level</span>
                <input
                  type="number"
                  step="0.1"
                  required
                  value={newProduct.reorder_level}
                  onChange={e => setNewProduct({ ...newProduct, reorder_level: e.target.value })}
                  placeholder="20"
                />
              </label>
            </div>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary">{product ? 'Save' : 'Create'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
