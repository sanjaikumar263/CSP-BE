const Product = require('../models/Product');
const { normalizeProductDeliveryConfig } = require('../utils/deliveryHelper');

// Helper to determine active base URL
const getBaseUrl = (req) => {
  if (process.env.BASE_URL) {
    return process.env.BASE_URL.replace(/\/+$/, '');
  }
  const protocol = req.protocol || 'http';
  const host = req.get('host') || 'localhost:5000';
  return `${protocol}://${host}`;
};

// Helper to normalize image URLs for client consumption
const normalizeImageUrl = (url, baseUrl) => {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('http://localhost:5000/uploads/')) {
    return url.replace('http://localhost:5000', baseUrl);
  }
  if (url.startsWith('/uploads/')) {
    return `${baseUrl}${url}`;
  }
  return url;
};

const DEFAULT_PARCEL_DETAILS = {
  weight: 1,
  length: 20,
  width: 15,
  height: 10,
  parcelNotes: 'Handle with care',
  itemCategoryDetails: '02',
  hscode: ''
};

const normalizeParcelDetails = (raw) => {
  const src = raw && typeof raw === 'object' ? raw : {};
  const weight = Number(src.weight);
  const length = Number(src.length);
  const width = Number(src.width);
  const height = Number(src.height);

  return {
    weight: Number.isFinite(weight) && weight > 0 ? Number(weight.toFixed(2)) : DEFAULT_PARCEL_DETAILS.weight,
    length: Number.isFinite(length) && length > 0 ? Number(length.toFixed(2)) : DEFAULT_PARCEL_DETAILS.length,
    width: Number.isFinite(width) && width > 0 ? Number(width.toFixed(2)) : DEFAULT_PARCEL_DETAILS.width,
    height: Number.isFinite(height) && height > 0 ? Number(height.toFixed(2)) : DEFAULT_PARCEL_DETAILS.height,
    parcelNotes: typeof src.parcelNotes === 'string' && src.parcelNotes.trim()
      ? src.parcelNotes.trim().slice(0, 200)
      : (typeof src.parcel_notes === 'string' && src.parcel_notes.trim()
        ? src.parcel_notes.trim().slice(0, 200)
        : DEFAULT_PARCEL_DETAILS.parcelNotes),
    itemCategoryDetails: typeof src.itemCategoryDetails === 'string' && src.itemCategoryDetails.trim()
      ? src.itemCategoryDetails.trim()
      : (typeof src.item_category_details === 'string' && src.item_category_details.trim()
        ? src.item_category_details.trim()
        : DEFAULT_PARCEL_DETAILS.itemCategoryDetails),
    hscode: typeof src.hscode === 'string' ? src.hscode.trim() : DEFAULT_PARCEL_DETAILS.hscode
  };
};

const normalizeSizeParcelDetails = (rawList) => {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map(sp => {
      const size = typeof sp?.size === 'string' ? sp.size.trim() : '';
      if (!size) return null;
      const toOptPosNum = (v) => {
        if (v === '' || v === null || v === undefined) return null;
        const n = Number(v);
        return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : null;
      };
      const weight = toOptPosNum(sp.weight);
      const length = toOptPosNum(sp.length);
      const width = toOptPosNum(sp.width);
      const height = toOptPosNum(sp.height);
      if (weight === null && length === null && width === null && height === null) {
        return null;
      }
      return { size, weight, length, width, height };
    })
    .filter(Boolean);
};

// Normalize single product
const normalizeProduct = (product, baseUrl) => {
  if (!product) return product;
  const p = product.toObject ? product.toObject() : { ...product };
  if (p.image) {
    p.image = normalizeImageUrl(p.image, baseUrl);
  }
  if (Array.isArray(p.images)) {
    p.images = p.images.map(img => normalizeImageUrl(img, baseUrl));
  }
  if (Array.isArray(p.colorImages)) {
    p.colorImages = p.colorImages.map(ci => ({
      color: ci.color,
      colorCode: ci.colorCode || '#0A305D',
      images: Array.isArray(ci.images) ? ci.images.map(img => normalizeImageUrl(img, baseUrl)) : []
    }));
  }
  if (Array.isArray(p.variants)) {
    p.variants = p.variants.map(v => ({
      ...v,
      image: v.image ? normalizeImageUrl(v.image, baseUrl) : ''
    }));
  }
  p.deliveryType = p.deliveryType === 'paid' ? 'paid' : 'free';
  p.deliveryCharge = p.deliveryType === 'paid' ? Number(Number(p.deliveryCharge || 0).toFixed(2)) : 0;
  p.parcelDetails = normalizeParcelDetails(p.parcelDetails);
  p.sizeParcelDetails = normalizeSizeParcelDetails(p.sizeParcelDetails);
  return p;
};

// Normalize gender input to ensure valid enum ('Women', 'Men', 'Kids', 'Unisex')
const normalizeGender = (val) => {
  if (!val || typeof val !== 'string') return 'Women';
  const lower = val.trim().toLowerCase();
  if (['men', 'male', 'man'].includes(lower)) return 'Men';
  if (['women', 'female', 'woman'].includes(lower)) return 'Women';
  if (['kids', 'kid', 'children', 'boys', 'girls', 'boy', 'girl'].includes(lower)) return 'Kids';
  if (['unisex'].includes(lower)) return 'Unisex';
  return val.trim();
};

// @desc    Create a new product
// @route   POST /api/products
// @access  Public / Admin
const createProduct = async (req, res) => {
  try {
    const {
      name,
      sku,
      price,
      salePrice,
      originalPrice,
      currency,
      category,
      categories,
      description,
      images,
      image,
      inStock,
      stockQuantity,
      status,
      tags,
      color,
      colors,
      sizes,
      sizePrices,
      variants,
      colorImages,
      fabric,
      occasion,
      gender,
      isNewProduct,
      isFeatured,
      sizeChart,
      deliveryType,
      deliveryCharge,
      parcelDetails,
      sizeParcelDetails
    } = req.body;

    if (!name || price === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Please provide both product name and price.'
      });
    }

    const deliveryCheck = normalizeProductDeliveryConfig({ deliveryType, deliveryCharge });
    if (!deliveryCheck.valid) {
      return res.status(400).json({
        success: false,
        message: deliveryCheck.error
      });
    }

    // Format colors cleanly
    const formattedColors = Array.isArray(colors)
      ? colors.map(c => typeof c === 'string' ? { name: c.trim(), code: '#0A305D' } : { name: (c.name || '').trim(), code: c.code || '#0A305D' }).filter(c => c.name)
      : (color ? [{ name: color.trim(), code: '#0A305D' }] : []);

    // Format sizes cleanly
    const formattedSizes = Array.isArray(sizes)
      ? sizes.map(s => typeof s === 'string' ? s.trim() : String(s)).filter(Boolean)
      : [];

    // Format colorImages cleanly
    const formattedColorImages = Array.isArray(colorImages)
      ? colorImages.map(ci => ({
          color: (ci.color || '').trim(),
          colorCode: ci.colorCode || '#0A305D',
          images: Array.isArray(ci.images) ? ci.images.filter(Boolean) : []
        })).filter(ci => ci.color && ci.images.length > 0)
      : [];

    // Calculate total variant stock if variants provided
    const hasVariants = Array.isArray(variants) && variants.length > 0;
    const totalVariantStock = hasVariants
      ? variants.reduce((sum, v) => sum + (parseInt(v.stockQuantity, 10) || 0), 0)
      : (stockQuantity !== undefined ? Number(stockQuantity) : 10);

    // Format sizePrices cleanly
    const formattedSizePrices = Array.isArray(sizePrices)
      ? sizePrices
          .map(sp => ({
            size: (sp.size || '').trim(),
            price: sp.price !== undefined && sp.price !== null && sp.price !== '' ? Number(sp.price) : Number(price),
            salePrice: sp.salePrice !== undefined && sp.salePrice !== null && sp.salePrice !== '' ? Number(sp.salePrice) : null
          }))
          .filter(sp => sp.size)
      : [];

    // Format variants
    const formattedVariants = hasVariants
      ? variants.map(v => {
          const matchingSizePrice = formattedSizePrices.find(sp => sp.size?.toLowerCase() === (v.size || '').trim().toLowerCase());
          const varPrice = v.price !== undefined && v.price !== null && v.price !== ''
            ? Number(v.price)
            : (matchingSizePrice ? matchingSizePrice.price : Number(price));
          const varSalePrice = v.salePrice !== undefined && v.salePrice !== null && v.salePrice !== ''
            ? Number(v.salePrice)
            : (matchingSizePrice ? matchingSizePrice.salePrice : (salePrice ? Number(salePrice) : null));

          return {
            id: v.id || `var-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
            color: (v.color || '').trim(),
            colorCode: v.colorCode || '#0A305D',
            size: (v.size || '').trim(),
            price: varPrice,
            salePrice: varSalePrice,
            stockQuantity: Math.max(0, parseInt(v.stockQuantity, 10) || 0),
            sku: (v.sku || '').trim(),
            inStock: (parseInt(v.stockQuantity, 10) || 0) > 0,
            image: v.image || ''
          };
        })
      : [];

    // Gather all image URLs from images, image, and colorImages
    let allImages = Array.isArray(images) ? [...images] : (image ? [image] : []);
    formattedColorImages.forEach(ci => {
      ci.images.forEach(img => {
        if (img && !allImages.includes(img)) {
          allImages.push(img);
        }
      });
    });

    const primaryImage = image || (allImages.length > 0 ? allImages[0] : '');

    const product = new Product({
      name,
      sku: sku || `CSP-${Date.now().toString().slice(-6)}`,
      price: Number(price),
      salePrice: salePrice ? Number(salePrice) : null,
      originalPrice: originalPrice ? Number(originalPrice) : null,
      currency: currency || 'MYR',
      category: category || 'General Sarees',
      categories: categories || (category ? [category] : ['Sarees']),
      description: description || '',
      images: allImages,
      image: primaryImage,
      inStock: totalVariantStock > 0,
      stockQuantity: totalVariantStock,
      status: status || 'published',
      tags: tags || [],
      color: color || (formattedColors.length > 0 ? formattedColors[0].name : ''),
      colors: formattedColors,
      sizes: formattedSizes,
      sizePrices: formattedSizePrices,
      variants: formattedVariants,
      colorImages: formattedColorImages,
      fabric: fabric || '',
      occasion: occasion || '',
      gender: normalizeGender(gender),
      isNewProduct: Boolean(isNewProduct),
      isFeatured: Boolean(isFeatured),
      sizeChart: sizeChart || null,
      deliveryType: deliveryCheck.deliveryType,
      deliveryCharge: deliveryCheck.deliveryCharge,
      parcelDetails: normalizeParcelDetails(parcelDetails),
      sizeParcelDetails: normalizeSizeParcelDetails(sizeParcelDetails)
    });

    const createdProduct = await product.save();
    const baseUrl = getBaseUrl(req);

    return res.status(201).json({
      success: true,
      message: 'Product created successfully',
      data: normalizeProduct(createdProduct, baseUrl)
    });
  } catch (error) {
    console.error('Error creating product:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create product',
      error: error.message
    });
  }
};

// @desc    List all products with filtering, search, and sorting
// @route   GET /api/products
// @access  Public
const getProducts = async (req, res) => {
  try {
    const { search, category, status, minPrice, maxPrice, sort, gender } = req.query;

    const query = {};

    // Filter by status if provided (e.g. published, draft)
    if (status) {
      query.status = status;
    }

    // Filter by category
    if (category && category.toLowerCase() !== 'all') {
      const categoryRegex = new RegExp(category, 'i');
      query.$or = [
        { category: categoryRegex },
        { categories: { $in: [categoryRegex] } }
      ];
    }

    // Filter by gender
    if (gender && gender.toLowerCase() !== 'all') {
      const genderVal = normalizeGender(gender);
      query.gender = new RegExp(`^${genderVal}$`, 'i');
    }

    // Search query by name, description, or SKU
    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      if (query.$or) {
        query.$and = [
          { $or: query.$or },
          {
            $or: [
              { name: searchRegex },
              { description: searchRegex },
              { sku: searchRegex },
              { category: searchRegex }
            ]
          }
        ];
        delete query.$or;
      } else {
        query.$or = [
          { name: searchRegex },
          { description: searchRegex },
          { sku: searchRegex },
          { category: searchRegex }
        ];
      }
    }

    // Price range filter
    if (minPrice || maxPrice) {
      query.price = {};
      if (minPrice) query.price.$gte = Number(minPrice);
      if (maxPrice) query.price.$lte = Number(maxPrice);
    }

    // Sort order
    let sortOptions = { createdAt: -1 }; // default newest first
    if (sort === 'price-low-high') {
      sortOptions = { price: 1 };
    } else if (sort === 'price-high-low') {
      sortOptions = { price: -1 };
    } else if (sort === 'oldest') {
      sortOptions = { createdAt: 1 };
    }

    const products = await Product.find(query).sort(sortOptions);
    const baseUrl = getBaseUrl(req);

    return res.status(200).json({
      success: true,
      count: products.length,
      data: products.map(p => normalizeProduct(p, baseUrl))
    });
  } catch (error) {
    console.error('Error fetching products:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve products',
      error: error.message
    });
  }
};

// @desc    Get single product by ID
// @route   GET /api/products/:id
// @access  Public
const getProductById = async (req, res) => {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    const baseUrl = getBaseUrl(req);

    return res.status(200).json({
      success: true,
      data: normalizeProduct(product, baseUrl)
    });
  } catch (error) {
    console.error('Error fetching product by ID:', error);
    return res.status(500).json({
      success: false,
      message: 'Invalid product ID or server error',
      error: error.message
    });
  }
};

// @desc    Update product by ID
// @route   PUT /api/products/:id
// @access  Public / Admin
const updateProduct = async (req, res) => {
  try {
    const updateData = { ...req.body };
    if (req.body.gender) {
      updateData.gender = normalizeGender(req.body.gender);
    }

    // Validate & normalize delivery configuration if provided
    if (updateData.deliveryType !== undefined || updateData.deliveryCharge !== undefined) {
      const deliveryCheck = normalizeProductDeliveryConfig({
        deliveryType: updateData.deliveryType !== undefined ? updateData.deliveryType : (Number(updateData.deliveryCharge) > 0 ? 'paid' : 'free'),
        deliveryCharge: updateData.deliveryCharge
      });
      if (!deliveryCheck.valid) {
        return res.status(400).json({
          success: false,
          message: deliveryCheck.error
        });
      }
      updateData.deliveryType = deliveryCheck.deliveryType;
      updateData.deliveryCharge = deliveryCheck.deliveryCharge;
    }

    if (updateData.parcelDetails !== undefined) {
      updateData.parcelDetails = normalizeParcelDetails(updateData.parcelDetails);
    }

    if (updateData.sizeParcelDetails !== undefined) {
      updateData.sizeParcelDetails = normalizeSizeParcelDetails(updateData.sizeParcelDetails);
    }
    // Format colors if provided
    if (updateData.colors) {
      updateData.colors = Array.isArray(updateData.colors)
        ? updateData.colors.map(c => typeof c === 'string' ? { name: c.trim(), code: '#0A305D' } : { name: (c.name || '').trim(), code: c.code || '#0A305D' }).filter(c => c.name)
        : [];
      if (!updateData.color && updateData.colors.length > 0) {
        updateData.color = updateData.colors[0].name;
      }
    }

    // Format sizes if provided
    if (updateData.sizes) {
      updateData.sizes = Array.isArray(updateData.sizes)
        ? updateData.sizes.map(s => typeof s === 'string' ? s.trim() : String(s)).filter(Boolean)
        : [];
    }

    // Format colorImages if provided
    if (updateData.colorImages) {
      updateData.colorImages = Array.isArray(updateData.colorImages)
        ? updateData.colorImages.map(ci => ({
            color: (ci.color || '').trim(),
            colorCode: ci.colorCode || '#0A305D',
            images: Array.isArray(ci.images) ? ci.images.filter(Boolean) : []
          })).filter(ci => ci.color && ci.images.length > 0)
        : [];
    }

    // Format sizePrices if provided
    if (updateData.sizePrices !== undefined) {
      updateData.sizePrices = Array.isArray(updateData.sizePrices)
        ? updateData.sizePrices
            .map(sp => ({
              size: (sp.size || '').trim(),
              price: sp.price !== undefined && sp.price !== null && sp.price !== '' ? Number(sp.price) : (updateData.price !== undefined ? Number(updateData.price) : 0),
              salePrice: sp.salePrice !== undefined && sp.salePrice !== null && sp.salePrice !== '' ? Number(sp.salePrice) : null
            }))
            .filter(sp => sp.size)
        : [];
    }

    // Format variants and sync stock if provided
    if (Array.isArray(updateData.variants)) {
      const sizePricesList = Array.isArray(updateData.sizePrices) ? updateData.sizePrices : [];
      updateData.variants = updateData.variants.map(v => {
        const matchingSizePrice = sizePricesList.find(sp => sp.size?.toLowerCase() === (v.size || '').trim().toLowerCase());
        const varPrice = v.price !== undefined && v.price !== null && v.price !== ''
          ? Number(v.price)
          : (matchingSizePrice ? matchingSizePrice.price : (updateData.price !== undefined ? Number(updateData.price) : null));
        const varSalePrice = v.salePrice !== undefined && v.salePrice !== null && v.salePrice !== ''
          ? Number(v.salePrice)
          : (matchingSizePrice ? matchingSizePrice.salePrice : (updateData.salePrice !== undefined ? Number(updateData.salePrice) : null));

        return {
          id: v.id || `var-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
          color: (v.color || '').trim(),
          colorCode: v.colorCode || '#0A305D',
          size: (v.size || '').trim(),
          price: varPrice,
          salePrice: varSalePrice,
          stockQuantity: Math.max(0, parseInt(v.stockQuantity, 10) || 0),
          sku: (v.sku || '').trim(),
          inStock: (parseInt(v.stockQuantity, 10) || 0) > 0,
          image: v.image || ''
        };
      });
      const totalStock = updateData.variants.reduce((sum, v) => sum + (parseInt(v.stockQuantity, 10) || 0), 0);
      updateData.stockQuantity = totalStock;
      updateData.inStock = totalStock > 0;
    }

    // Consolidate images from colorImages into updateData.images if colorImages passed
    if (Array.isArray(updateData.colorImages) && updateData.colorImages.length > 0) {
      const allImgs = Array.isArray(updateData.images) ? [...updateData.images] : [];
      updateData.colorImages.forEach(ci => {
        ci.images.forEach(img => {
          if (img && !allImgs.includes(img)) {
            allImgs.push(img);
          }
        });
      });
      updateData.images = allImgs;
      if (!updateData.image && allImgs.length > 0) {
        updateData.image = allImgs[0];
      }
    }

    // Clean localhost:5000 prefixes if any
    if (updateData.image && typeof updateData.image === 'string' && updateData.image.startsWith('http://localhost:5000/uploads/')) {
      updateData.image = updateData.image.replace('http://localhost:5000', '');
    }
    if (Array.isArray(updateData.images)) {
      updateData.images = updateData.images.map(img => (typeof img === 'string' && img.startsWith('http://localhost:5000/uploads/') ? img.replace('http://localhost:5000', '') : img));
    }
    if (Array.isArray(updateData.colorImages)) {
      updateData.colorImages = updateData.colorImages.map(ci => ({
        ...ci,
        images: Array.isArray(ci.images)
          ? ci.images.map(img => (typeof img === 'string' && img.startsWith('http://localhost:5000/uploads/') ? img.replace('http://localhost:5000', '') : img))
          : []
      }));
    }

    const updatedProduct = await Product.findByIdAndUpdate(
      req.params.id,
      { $set: updateData },
      { new: true, runValidators: true }
    );

    if (!updatedProduct) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    const baseUrl = getBaseUrl(req);

    return res.status(200).json({
      success: true,
      message: 'Product updated successfully',
      data: normalizeProduct(updatedProduct, baseUrl)
    });
  } catch (error) {
    console.error('Error updating product:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update product',
      error: error.message
    });
  }
};

// @desc    Delete product by ID
// @route   DELETE /api/products/:id
// @access  Public / Admin
const deleteProduct = async (req, res) => {
  try {
    const deletedProduct = await Product.findByIdAndDelete(req.params.id);

    if (!deletedProduct) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Product deleted successfully',
      data: deletedProduct
    });
  } catch (error) {
    console.error('Error deleting product:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete product',
      error: error.message
    });
  }
};

// @desc    Get latest products
// @route   GET /api/products/latest
// @access  Public
const getLatestProducts = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 6;
    const { category, status, gender } = req.query;

    const query = {};

    // Filter by status (default to published unless specified)
    if (status) {
      if (status !== 'all') {
        query.status = status;
      }
    } else {
      query.status = 'published';
    }

    // Filter by category if provided
    if (category && category.toLowerCase() !== 'all') {
      const categoryRegex = new RegExp(category, 'i');
      query.$or = [
        { category: categoryRegex },
        { categories: { $in: [categoryRegex] } }
      ];
    }

    // Filter by gender if provided
    if (gender && gender.toLowerCase() !== 'all') {
      const genderVal = normalizeGender(gender);
      query.gender = new RegExp(`^${genderVal}$`, 'i');
    }

    const products = await Product.find(query)
      .sort({ createdAt: -1 })
      .limit(limit);

    const baseUrl = getBaseUrl(req);

    return res.status(200).json({
      success: true,
      count: products.length,
      limit,
      data: products.map(p => normalizeProduct(p, baseUrl))
    });
  } catch (error) {
    console.error('Error fetching latest products:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve latest products',
      error: error.message
    });
  }
};

module.exports = {
  createProduct,
  getProducts,
  getLatestProducts,
  getProductById,
  updateProduct,
  deleteProduct
};
