package resources

import (
	"context"
	"time"

	"github.com/gotidy/ptr"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/amplifygen3"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const AmplifyGen3SourceUploadResource = "AmplifyGen3SourceUpload"

func init() {
	registry.Register(&registry.Registration{
		Name:     AmplifyGen3SourceUploadResource,
		Scope:    nuke.Account,
		Resource: &AmplifyGen3SourceUpload{},
		Lister:   &AmplifyGen3SourceUploadLister{},
	})
}

type AmplifyGen3SourceUploadLister struct {
	AmplifyGen3
	svc AmplifyGen3API
}

func (l *AmplifyGen3SourceUploadLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)
	resources := make([]resource.Resource, 0)

	if !l.IsSupportedRegion(opts.Region.Name) {
		return resources, nil
	}

	svc := l.svc
	if svc == nil {
		svc = amplifygen3.NewFromConfig(*opts.Config)
	}

	paginator := amplifygen3.NewListSourceUploadsPaginator(svc, &amplifygen3.ListSourceUploadsInput{
		MaxResults: aws.Int32(amplifyGen3MaxResults),
	})

	for paginator.HasMorePages() {
		resp, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for _, item := range resp.SourceUploads {
			resources = append(resources, &AmplifyGen3SourceUpload{
				svc:             svc,
				ID:              item.SourceUploadId,
				SizeInBytes:     item.SizeInBytes,
				CreatedAt:       item.CreatedAt,
				UploadExpiresAt: item.UploadExpiresAt,
			})
		}
	}

	return resources, nil
}

// AmplifyGen3SourceUpload is a source archive uploaded for a manual Amplify Gen 3 deployment. It has no ARN and
// no tags.
type AmplifyGen3SourceUpload struct {
	svc AmplifyGen3API

	ID              *string    `description:"The ID of the source upload"`
	SizeInBytes     *int64     `description:"The size of the source upload, in bytes"`
	CreatedAt       *time.Time `description:"The time that the source upload was created"`
	UploadExpiresAt *time.Time `description:"The time that the source upload expires"`
}

func (r *AmplifyGen3SourceUpload) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteSourceUpload(ctx, &amplifygen3.DeleteSourceUploadInput{
		SourceUploadId: r.ID,
	})
	if amplifyGen3IsNotFound(err) {
		return nil
	}

	return err
}

func (r *AmplifyGen3SourceUpload) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *AmplifyGen3SourceUpload) String() string {
	return ptr.ToString(r.ID)
}
